"""RetinaFace (Deng et al. 2020) in PyTorch, ported from biubug6/Pytorch_Retinaface (MIT License) via
batch-face (MIT). Weights: the public WIDER FACE-trained checkpoints (mobilenet0.25_Final.pth,
Resnet50_Final.pth), mirrored at github.com/elliottzheng/face-detection releases 0.0.1.

Used for (1) detecting human query faces + 5 landmarks, and (2) Baseline H: the Faces in Things paper's
doppelganger representation = multi-scale features of the shared (SSH) layer before the heads, average-pooled
over the face box (Hamilton et al. 2024, Sec. 4.2). The paper used RetinaFace *fine-tuned on animal + pareidolic
faces*; that checkpoint is not public (GitHub issue #2, unanswered), so here the WIDER FACE weights are used.
"""

from itertools import product
from math import ceil

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as F
import torchvision
import torchvision.models._utils as _utils
from torchvision.ops import nms

URLS = {"mobilenet": "https://github.com/elliottzheng/face-detection/releases/download/0.0.1/mobilenet0.25_Final.pth",
        "resnet50": "https://github.com/elliottzheng/face-detection/releases/download/0.0.1/Resnet50_Final.pth"}
MEAN_BGR = (104.0, 117.0, 123.0)


def conv_bn(inp, oup, stride=1, leaky=0):
    return nn.Sequential(nn.Conv2d(inp, oup, 3, stride, 1, bias=False), nn.BatchNorm2d(oup),
                         nn.LeakyReLU(negative_slope=leaky, inplace=True))


def conv_bn_no_relu(inp, oup, stride):
    return nn.Sequential(nn.Conv2d(inp, oup, 3, stride, 1, bias=False), nn.BatchNorm2d(oup))


def conv_bn1X1(inp, oup, stride, leaky=0):
    return nn.Sequential(nn.Conv2d(inp, oup, 1, stride, padding=0, bias=False), nn.BatchNorm2d(oup),
                         nn.LeakyReLU(negative_slope=leaky, inplace=True))


def conv_dw(inp, oup, stride, leaky=0.1):
    return nn.Sequential(nn.Conv2d(inp, inp, 3, stride, 1, groups=inp, bias=False), nn.BatchNorm2d(inp),
                         nn.LeakyReLU(negative_slope=leaky, inplace=True),
                         nn.Conv2d(inp, oup, 1, 1, 0, bias=False), nn.BatchNorm2d(oup),
                         nn.LeakyReLU(negative_slope=leaky, inplace=True))


class SSH(nn.Module):
    def __init__(self, cin, cout):
        super().__init__()
        leaky = 0.1 if cout <= 64 else 0
        self.conv3X3 = conv_bn_no_relu(cin, cout // 2, stride=1)
        self.conv5X5_1 = conv_bn(cin, cout // 4, stride=1, leaky=leaky)
        self.conv5X5_2 = conv_bn_no_relu(cout // 4, cout // 4, stride=1)
        self.conv7X7_2 = conv_bn(cout // 4, cout // 4, stride=1, leaky=leaky)
        self.conv7x7_3 = conv_bn_no_relu(cout // 4, cout // 4, stride=1)

    def forward(self, x):
        c5_1 = self.conv5X5_1(x)
        return F.relu(torch.cat([self.conv3X3(x), self.conv5X5_2(c5_1), self.conv7x7_3(self.conv7X7_2(c5_1))], 1))


class FPN(nn.Module):
    def __init__(self, cins, cout):
        super().__init__()
        leaky = 0.1 if cout <= 64 else 0
        self.output1 = conv_bn1X1(cins[0], cout, 1, leaky)
        self.output2 = conv_bn1X1(cins[1], cout, 1, leaky)
        self.output3 = conv_bn1X1(cins[2], cout, 1, leaky)
        self.merge1 = conv_bn(cout, cout, leaky=leaky)
        self.merge2 = conv_bn(cout, cout, leaky=leaky)

    def forward(self, x):
        x = list(x.values())
        o1, o2, o3 = self.output1(x[0]), self.output2(x[1]), self.output3(x[2])
        o2 = self.merge2(o2 + F.interpolate(o3, size=o2.shape[2:], mode="nearest"))
        o1 = self.merge1(o1 + F.interpolate(o2, size=o1.shape[2:], mode="nearest"))
        return [o1, o2, o3]


class MobileNetV1(nn.Module):
    def __init__(self):
        super().__init__()
        self.stage1 = nn.Sequential(conv_bn(3, 8, 2, leaky=0.1), conv_dw(8, 16, 1), conv_dw(16, 32, 2),
                                    conv_dw(32, 32, 1), conv_dw(32, 64, 2), conv_dw(64, 64, 1))
        self.stage2 = nn.Sequential(conv_dw(64, 128, 2), *[conv_dw(128, 128, 1) for _ in range(5)])
        self.stage3 = nn.Sequential(conv_dw(128, 256, 2), conv_dw(256, 256, 1))
        self.avg = nn.AdaptiveAvgPool2d((1, 1))
        self.fc = nn.Linear(256, 1000)


class Head(nn.Module):
    def __init__(self, cin, k):
        super().__init__()
        self.conv1x1 = nn.Conv2d(cin, 2 * k, 1)
        self.k = k

    def forward(self, x):
        return self.conv1x1(x).permute(0, 2, 3, 1).reshape(x.shape[0], -1, self.k)


CFG = {"mobilenet": dict(return_layers={"stage1": 1, "stage2": 2, "stage3": 3}, in_channel=32, out_channel=64),
       "resnet50": dict(return_layers={"layer2": 1, "layer3": 2, "layer4": 3}, in_channel=256, out_channel=256)}
MIN_SIZES, STEPS, VAR = [[16, 32], [64, 128], [256, 512]], [8, 16, 32], (0.1, 0.2)


class RetinaFace(nn.Module):
    def __init__(self, network="resnet50"):
        super().__init__()
        cfg = CFG[network]
        backbone = MobileNetV1() if network == "mobilenet" else torchvision.models.resnet50()
        self.body = _utils.IntermediateLayerGetter(backbone, cfg["return_layers"])
        c, o = cfg["in_channel"], cfg["out_channel"]
        self.fpn = FPN([c * 2, c * 4, c * 8], o)
        self.ssh1, self.ssh2, self.ssh3 = SSH(o, o), SSH(o, o), SSH(o, o)
        self.ClassHead = nn.ModuleList([Head(o, 2) for _ in range(3)])
        self.BboxHead = nn.ModuleList([Head(o, 4) for _ in range(3)])
        self.LandmarkHead = nn.ModuleList([Head(o, 10) for _ in range(3)])
        # Head k = values per anchor; 2 anchors per location -> conv outputs 2*k channels

    def features(self, x):
        """Shared multi-scale SSH features (strides 8, 16, 32) before the task heads."""
        fpn = self.fpn(self.body(x))
        return [self.ssh1(fpn[0]), self.ssh2(fpn[1]), self.ssh3(fpn[2])]

    def forward(self, x):
        f = self.features(x)
        loc = torch.cat([self.BboxHead[i](v) for i, v in enumerate(f)], 1)
        conf = torch.cat([self.ClassHead[i](v) for i, v in enumerate(f)], 1)
        ldm = torch.cat([self.LandmarkHead[i](v) for i, v in enumerate(f)], 1)
        return loc, F.softmax(conf, -1), ldm


def _fix_head_keys(sd):
    """Checkpoint head convs are named conv1x1 with (anchors * k) outputs, matching Head above."""
    return {k.replace("module.", "", 1) if k.startswith("module.") else k: v for k, v in sd.items()}


def load_retinaface(network="resnet50", device="cpu", cache_dir=None):
    m = RetinaFace(network)
    sd = torch.hub.load_state_dict_from_url(URLS[network], model_dir=None if cache_dir is None else str(cache_dir),
                                            map_location="cpu", progress=False)
    sd = _fix_head_keys(sd)
    missing, unexpected = m.load_state_dict(sd, strict=False)
    missing = [k for k in missing if not k.startswith("body.fc") and "num_batches" not in k]
    assert not missing, f"missing keys: {missing[:5]}"
    assert all(k.startswith("body.") and ("fc" in k or "avg" in k) for k in unexpected) or not unexpected, unexpected[:5]
    return m.eval().to(device).requires_grad_(False)


def to_input(img, max_side=640):
    """PIL RGB -> (1,3,H,W) BGR mean-subtracted tensor (biubug6 preprocessing) and the resize factor."""
    W, H = img.size
    r = max_side / max(W, H)
    im = img.resize((round(W * r), round(H * r)), resample=2) if r != 1 else img  # bilinear
    a = np.asarray(im, dtype=np.float32)[:, :, ::-1] - np.array(MEAN_BGR, dtype=np.float32)
    return torch.from_numpy(a.copy()).permute(2, 0, 1)[None], r


def priors(h, w):
    anchors = []
    for k, step in enumerate(STEPS):
        fh, fw = ceil(h / step), ceil(w / step)
        for i, j in product(range(fh), range(fw)):
            for ms in MIN_SIZES[k]:
                anchors += [(j + 0.5) * step / w, (i + 0.5) * step / h, ms / w, ms / h]
    return torch.tensor(anchors).view(-1, 4)


@torch.no_grad()
def detect(model, img, conf_thresh=0.5, nms_thresh=0.4, max_side=640):
    """Returns list of dicts {box:[x,y,w,h], score, landmarks5:[[x,y]*5]} in original image coordinates.
    Landmark order: left eye, right eye (image left/right), nose, mouth left, mouth right."""
    dev = next(model.parameters()).device
    x, r = to_input(img, max_side)
    x = x.to(dev)
    loc, conf, ldm = model(x)
    h, w = x.shape[2:]
    P = priors(h, w).to(dev)
    boxes = torch.cat([P[:, :2] + loc[0, :, :2] * VAR[0] * P[:, 2:], P[:, 2:] * torch.exp(loc[0, :, 2:] * VAR[1])], 1)
    boxes[:, :2] -= boxes[:, 2:] / 2
    boxes[:, 2:] += boxes[:, :2]
    lm = torch.cat([P[:, :2] + ldm[0, :, 2 * i:2 * i + 2] * VAR[0] * P[:, 2:] for i in range(5)], 1)
    scale = torch.tensor([w, h], device=dev, dtype=torch.float32)
    boxes = boxes * scale.repeat(2) / r
    lm = lm * scale.repeat(5) / r
    s = conf[0, :, 1]
    keep = s > conf_thresh
    boxes, lm, s = boxes[keep], lm[keep], s[keep]
    k = nms(boxes, s, nms_thresh)
    out = []
    for i in k.tolist():
        x1, y1, x2, y2 = boxes[i].tolist()
        out.append({"box": [x1, y1, x2 - x1, y2 - y1], "score": float(s[i]),
                    "landmarks5": lm[i].view(5, 2).tolist()})
    return out


@torch.no_grad()
def box_pooled_features(model, img, box, max_side=640):
    """Baseline H descriptor: SSH features at each scale averaged over the face box, each level L2-normalised,
    concatenated (3 * C dims). Box in original image coordinates [x, y, w, h]."""
    dev = next(model.parameters()).device
    x, r = to_input(img, max_side)
    feats = model.features(x.to(dev))
    out = []
    for f, step in zip(feats, STEPS):
        bx, by, bw, bh = [v * r / step for v in box]
        x0, y0 = int(np.floor(bx)), int(np.floor(by))
        x1, y1 = max(int(np.ceil(bx + bw)), x0 + 1), max(int(np.ceil(by + bh)), y0 + 1)
        x0, y0 = min(max(x0, 0), f.shape[3] - 1), min(max(y0, 0), f.shape[2] - 1)
        x1, y1 = min(max(x1, x0 + 1), f.shape[3]), min(max(y1, y0 + 1), f.shape[2])
        v = f[0, :, y0:y1, x0:x1].mean((1, 2))
        out.append(F.normalize(v, dim=0))
    return torch.cat(out).cpu()
