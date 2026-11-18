// Interactive 3D Puppet Stage powered by Three.js & Real-Time Linear Blend Skinning
import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js';
import { OrbitControls } from 'https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/controls/OrbitControls.js';
import {
  extractSkeletonJoints,
  computeSkinningWeights,
  mapHandToPuppet,
  deformMesh,
  BONES
} from './rigging.mjs';

export class PuppetStage {
  constructor(canvasElement, videoElement = null) {
    this.canvas = canvasElement;
    this.videoElement = videoElement;
    this.active = false;
    this.arMode = true;
    this.videoTexture = null;
    this.mesh = null;
    this.geometry = null;
    this.material = null;
    this.restPositions = null;
    this.animatedPositions = null;
    this.restJoints = null;
    this.currentTargetJoints = null;
    this.skinWeights = null;
    this.boneVisuals = null;
    this.showBones = true;

    this.initScene();
  }

  initScene() {
    this.scene = new THREE.Scene();

    const width = this.canvas.clientWidth || 800;
    const height = this.canvas.clientHeight || 480;

    this.camera = new THREE.PerspectiveCamera(45, width / height, 0.1, 100);
    this.camera.position.set(0, 0, 3.2);

    this.renderer = new THREE.WebGLRenderer({
      canvas: this.canvas,
      antialias: true,
      powerPreference: 'high-performance'
    });
    this.renderer.setSize(width, height, false);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;

    // Lights
    const ambient = new THREE.AmbientLight(0xffffff, 0.85);
    this.scene.add(ambient);

    this.dirLight1 = new THREE.DirectionalLight(0xffffff, 1.4);
    this.dirLight1.position.set(1.5, 4.5, 2.5);
    this.dirLight1.castShadow = true;
    this.dirLight1.shadow.mapSize.width = 1024;
    this.dirLight1.shadow.mapSize.height = 1024;
    this.dirLight1.shadow.camera.near = 0.5;
    this.dirLight1.shadow.camera.far = 12;
    this.dirLight1.shadow.bias = -0.001;
    this.scene.add(this.dirLight1);

    const dirLight2 = new THREE.DirectionalLight(0x7451ef, 0.45);
    dirLight2.position.set(-3, -2, -2);
    this.scene.add(dirLight2);

    // Floor grid (for studio mode)
    this.grid = new THREE.GridHelper(4, 20, 0x4f497a, 0x272440);
    this.grid.position.y = -1.1;
    this.scene.add(this.grid);

    // Transparent Shadow Catcher Plane for Tabletop AR
    const shadowGeo = new THREE.PlaneGeometry(14, 14);
    const shadowMat = new THREE.ShadowMaterial({ opacity: 0.55 });
    this.shadowPlane = new THREE.Mesh(shadowGeo, shadowMat);
    this.shadowPlane.rotation.x = -Math.PI / 2;
    this.shadowPlane.position.y = -1.1;
    this.shadowPlane.receiveShadow = true;
    this.scene.add(this.shadowPlane);

    // Video texture background for AR
    if (this.videoElement) {
      this.videoTexture = new THREE.VideoTexture(this.videoElement);
      this.videoTexture.colorSpace = THREE.SRGBColorSpace;
    }

    this.setArMode(this.arMode);

    this.render = this.render.bind(this);
    requestAnimationFrame(this.render);
  }

  setArMode(enabled) {
    this.arMode = enabled;
    if (enabled && this.videoTexture) {
      this.scene.background = this.videoTexture;
      this.shadowPlane.visible = true;
      this.grid.visible = false;
    } else {
      this.scene.background = new THREE.Color(0x13121d);
      this.shadowPlane.visible = false;
      this.grid.visible = true;
    }
  }

  resize() {
    const width = this.canvas.clientWidth;
    const height = this.canvas.clientHeight;
    if (width && height) {
      this.camera.aspect = width / height;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(width, height, false);
    }
  }

  loadCharacter(meshData, textureBlobUrl) {
    if (this.mesh) {
      this.scene.remove(this.mesh);
      if (this.boneVisuals) this.scene.remove(this.boneVisuals);
    }

    this.restPositions = new Float32Array(meshData.positions);
    this.animatedPositions = new Float32Array(meshData.positions);

    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(this.animatedPositions, 3));
    this.geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(meshData.normals), 3));
    this.geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(meshData.uvs), 2));
    this.geometry.setIndex(new THREE.BufferAttribute(new Uint32Array(meshData.indices), 1));

    // Material with texture
    if (textureBlobUrl) {
      const loader = new THREE.TextureLoader();
      const texture = loader.load(textureBlobUrl);
      texture.colorSpace = THREE.SRGBColorSpace;
      this.material = new THREE.MeshStandardMaterial({
        map: texture,
        roughness: 0.5,
        metalness: 0.1,
        side: THREE.DoubleSide
      });
    } else {
      this.material = new THREE.MeshStandardMaterial({
        color: 0x6c4cff,
        roughness: 0.4,
        metalness: 0.2,
        side: THREE.DoubleSide
      });
    }

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.scene.add(this.mesh);

    // Auto-Rigging
    this.restJoints = extractSkeletonJoints(this.restPositions);
    this.currentTargetJoints = JSON.parse(JSON.stringify(this.restJoints));
    this.skinWeights = computeSkinningWeights(this.restPositions, this.restJoints);

    this.createSkeletonVisuals();
    this.active = true;
    this.resize();
  }

  createSkeletonVisuals() {
    if (this.boneVisuals) this.scene.remove(this.boneVisuals);
    this.boneVisuals = new THREE.Group();

    // Bone lines definition
    const bonePairs = [
      ['root', 'chest'],
      ['chest', 'head'],
      ['chest', 'leftArm'],
      ['chest', 'rightArm'],
      ['root', 'leftLeg'],
      ['root', 'rightLeg']
    ];

    const lineMat = new THREE.LineBasicMaterial({ color: 0x00ffcc, linewidth: 3, depthTest: false });
    this.boneLineGeometries = [];

    for (const [aName, bName] of bonePairs) {
      const a = this.restJoints[aName];
      const b = this.restJoints[bName];
      const lineGeom = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(a.x, a.y, a.z),
        new THREE.Vector3(b.x, b.y, b.z)
      ]);
      const line = new THREE.Line(lineGeom, lineMat);
      line.renderOrder = 999;
      this.boneLineGeometries.push({ geom: lineGeom, aName, bName });
      this.boneVisuals.add(line);
    }

    // Joint markers
    const jointMat = new THREE.MeshBasicMaterial({ color: 0xff3366, depthTest: false });
    this.jointMeshes = {};
    for (const name of BONES) {
      const jPos = this.restJoints[name];
      const sphere = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 12), jointMat);
      sphere.position.set(jPos.x, jPos.y, jPos.z);
      sphere.renderOrder = 1000;
      this.jointMeshes[name] = sphere;
      this.boneVisuals.add(sphere);
    }

    this.boneVisuals.visible = this.showBones;
    this.scene.add(this.boneVisuals);
  }

  updateHandPose(landmarks) {
    if (!this.active || !this.restJoints || !landmarks || landmarks.length < 21) return;

    // 1. Map MediaPipe hand landmarks to 3D puppet joints
    this.currentTargetJoints = mapHandToPuppet(landmarks, this.restJoints, { mirror: true, scale: 1.1 });

    // 2. Deform 3D mesh vertices via Linear Blend Skinning
    deformMesh(
      this.restPositions,
      this.animatedPositions,
      this.skinWeights,
      this.restJoints,
      this.currentTargetJoints
    );

    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.computeVertexNormals();

    // 3. Update skeleton visuals
    if (this.boneVisuals && this.boneVisuals.visible) {
      for (const { geom, aName, bName } of this.boneLineGeometries) {
        const a = this.currentTargetJoints[aName];
        const b = this.currentTargetJoints[bName];
        const posAttr = geom.attributes.position;
        posAttr.setXYZ(0, a.x, a.y, a.z);
        posAttr.setXYZ(1, b.x, b.y, b.z);
        posAttr.needsUpdate = true;
      }
      for (const name of BONES) {
        const j = this.currentTargetJoints[name];
        if (this.jointMeshes[name]) {
          this.jointMeshes[name].position.set(j.x, j.y, j.z);
        }
      }
    }
  }

  resetPose() {
    if (!this.active || !this.restJoints) return;
    this.animatedPositions.set(this.restPositions);
    this.geometry.attributes.position.needsUpdate = true;
    this.geometry.computeVertexNormals();

    if (this.boneVisuals) {
      for (const { geom, aName, bName } of this.boneLineGeometries) {
        const a = this.restJoints[aName];
        const b = this.restJoints[bName];
        geom.attributes.position.setXYZ(0, a.x, a.y, a.z);
        geom.attributes.position.setXYZ(1, b.x, b.y, b.z);
        geom.attributes.position.needsUpdate = true;
      }
      for (const name of BONES) {
        const j = this.restJoints[name];
        if (this.jointMeshes[name]) this.jointMeshes[name].position.set(j.x, j.y, j.z);
      }
    }
  }

  setBonesVisible(visible) {
    this.showBones = visible;
    if (this.boneVisuals) this.boneVisuals.visible = visible;
  }

  render() {
    requestAnimationFrame(this.render);
    if (this.controls) this.controls.update();
    if (this.renderer && this.scene && this.camera) {
      this.renderer.render(this.scene, this.camera);
    }
  }
}
