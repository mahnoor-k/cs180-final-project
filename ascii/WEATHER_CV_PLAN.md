# Satellite computer vision weather layer

## One-line pitch

We use recent NOAA GOES-West satellite imagery and a lightweight CNN to estimate cloud cover and short-term weather conditions over Berkeley, then use the model confidence to shape the campus sky. The current weather feed remains the baseline, while the vision model adds a visible computer-vision component and can fall back cleanly when imagery is delayed or uncertain.

## Prototype implemented on this branch

1. The local app fetches paired GOES-18 ABI C02/C13 scans anonymously from NOAA's public S3 bucket, reads only the Berkeley crop with HTTP byte ranges, and stores a 64×64 patch plus a higher-contrast preview. The crop covers about 32 km, so it describes regional conditions.
2. A compact CNN uses the calibrated C13 infrared crop. It predicts four coarse classes (clear, partly cloudy, overcast, rain) and a cloud-cover fraction. Fog remains a separate, low-confidence visibility/humidity signal; the satellite model does not claim to classify it.
3. Cloud motion compares C13 crops over a 512 km regional field, using the newest scan and a scan up to 25 minutes earlier. Phase correlation tracks image texture; a consistent cold-cloud centroid shift is shown only as a low-confidence estimate. The reported speed is cloud-top motion, not surface wind.
4. The panel shows the image, scan time, class confidence, cloud estimate, and motion arrow/speed. A user-controlled checkbox can make a small cloud-only blend when the current scan is under 30 minutes old and class confidence is at least 40%. It never adds satellite rain or fog. Historical time selection and manual presets bypass the satellite blend.
4. Running `browser/serve.py` starts acquisition with the game and refreshes every five minutes. If CV packages are missing, the launcher installs them once into an ignored project-local virtual environment in the background. Missing data or a failed install leaves the existing weather experience available.

### Data and evaluation

`collect_dataset.py` pairs hourly Open-Meteo weather model labels with GOES scans from the same time window. These are **weak labels**, not independent satellite ground truth or station observations. A recent smoke run collected 78 examples across four classes. Training holds out the latest two whole dates to reduce adjacent-frame leakage.

On the current small sample, the held-out model reached 50% class accuracy (12 samples) against a 25% majority-class baseline. Cloud-cover MAE was 0.29 against 0.44 for the training-mean baseline. This is a working demonstration, not a validated forecast model; confidence gating and the existing measured weather remain important.

To reproduce collection and training:

```sh
python3 ascii/weather_cv/collect_dataset.py
python3 ascii/weather_cv/train.py
python3 -m unittest discover -s ascii/weather_cv -p 'test_*.py' -v
```

Raw training data is written under the ignored `ascii/weather_cv/data/` directory. The small trained model and its evaluation metadata are packaged with the browser app.

GOES-West is NOAA's operational geostationary satellite for the western U.S. Its ABI imagery can provide frequent views of the region, and NOAA distributes GOES data through open data platforms including AWS. Channel resolution varies: the best visible band is about 0.5 km per pixel and infrared bands are coarser. This is useful for regional cloud patterns, but it cannot resolve individual campus blocks. [NOAA GOES satellites](https://www.nesdis.noaa.gov/our-satellites/currently-flying/geostationary-satellites) · [ABI scan modes and channel summary](https://www.nesdis.noaa.gov/our-satellites/currently-flying/goes-east-west/abi-scan-mode-information-and-channel-summary) · [NOAA GOES open data on AWS](https://registry.opendata.aws/noaa-goes/)

## Proposed pipeline

```text
GOES-West ABI frames ──► crop / normalize / short sequence ──► compact CNN
                                                                  │
Open-Meteo + nearby station observations ──► labels / baseline ───┤
                                                                  ▼
                                            class probabilities + confidence
                                                                  │
                                   confidence-aware blend / fallback
                                                                  │
                          campus sky, weather panel, and timestamp
```

The image model should estimate visual sky conditions, not claim to measure rain at Wheeler Hall. For an initial implementation, use Open-Meteo and nearby station observations for the measured weather display and labels; use the image model as an independently visible estimate. NOAA describes satellite fog detection as an inference from multiple spectral and temperature signals, and notes that satellite measurements do not directly observe cloud-base height. Treat “fog-risk” as uncertain unless surface visibility or humidity data agrees. [NOAA fog and low-cloud guidance](https://goes-r.noaa.gov/downloads/resources/education/documents/fog-and-low-clouds-back.pdf) · [Open-Meteo forecast variables](https://open-meteo.com/en/docs)

## Labels and evaluation

- The initial collector aligns GOES C13 scans with Open-Meteo hourly weather-code, cloud-cover, precipitation, visibility, and humidity values. At present, Open-Meteo model values are the only training labels; they are not independent truth.
- Whole UTC dates are held out from training. The report includes macro-F1, accuracy, cloud-cover MAE, and majority-class / training-mean baselines. The small current dataset does not support reliable calibration claims.
- A next data-quality step is to add nearby METAR/ASOS observations as independently sourced labels, then grow the date range across seasons before treating outputs as forecasts.
- The card shows model confidence and source timestamp. Stale or uncertain estimates stay out of the live scene blend.

## Prototype integration

The current branch includes the data proof, compact model artifact, weather-panel card, and optional cloud-only scene blend. Preprocessing is shared between training and inference. The next step is independent ground-truth collection, then a larger chronological evaluation before expanding the scene blend.

## Scope and limitations

- This is a prototype weather-vision feature, not a new weather service or a claim of block-level forecasting.
- Satellite pixels cover hundreds of meters to kilometers. Local fog, drizzle, and conditions between buildings need ground observations; imagery alone is not enough.
- The CNN is a visual estimate. It should not override the measured forecast when confidence is low or inputs disagree.
- Cache a small cropped image and prediction rather than downloading full-resolution scenes on every animation frame.
- No people, faces, or crowd counts are needed for this feature.
