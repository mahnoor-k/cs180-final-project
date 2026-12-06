# Satellite computer vision weather layer

## One-line pitch

We use recent NOAA GOES-West satellite imagery and a lightweight CNN to estimate cloud cover and short-term weather conditions over Berkeley, then use the model confidence to shape the campus sky. The current weather feed remains the baseline, while the vision model adds a visible computer-vision component and can fall back cleanly when imagery is delayed or uncertain.

## What the demo would do

1. Fetch the newest GOES-West ABI image sequence and crop a small region around UC Berkeley.
2. Convert a few visible and infrared bands into normalized image channels. Use infrared channels at night, when visible imagery is unavailable.
3. Run a compact transfer-learned CNN, such as MobileNetV3-Small, on the last three frames. Predict clear, partly cloudy, overcast, rain-risk, and fog-risk probabilities, plus a cloud-cover estimate and confidence score.
4. Show the satellite crop, capture time, model label, confidence, and a small trend arrow in the Weather panel.
5. Blend the vision estimate into the live campus sky. Let the user keep the existing weather presets and **Current conditions** reset.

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

- Align each satellite sequence with hourly weather-code, cloud-cover, precipitation, visibility, and temperature observations for the same time window.
- Use nearby METAR/ASOS observations where available as the strongest labels for visibility, precipitation, and cloud layers. Keep the campus weather API as the live baseline, not as the only ground truth.
- Split training and evaluation by whole dates, so adjacent satellite frames do not leak into both sets.
- Report macro-F1 for the five classes, mean absolute error for cloud cover, and a confidence calibration score. Compare against simple baselines: previous-frame persistence and the existing live weather feed.
- Show the model's confidence and source timestamp. If the frame is stale, missing, or low-confidence, use the current live weather and mark the CV estimate unavailable.

## Integration stages

1. **Data proof:** fetch and display a Berkeley-area GOES-West crop with a timestamp; document refresh delay, missing frames, and image scale.
2. **Model proof:** train/evaluate the small classifier on date-separated samples and save a compact model artifact. Keep preprocessing identical between training and inference.
3. **UI proof:** add an “Imagery estimate” card with crop, predicted state, confidence, and a CV on/off switch. Do not change the existing day, time, manual presets, or current-conditions reset.
4. **Scene blend:** use high-confidence predictions to adjust cloud tint and fog amount; require agreement with measured precipitation before rendering rain. Fall back to the existing weather feed when the model is uncertain.

## Scope and limitations

- This is a prototype weather-vision feature, not a new weather service or a claim of block-level forecasting.
- Satellite pixels cover hundreds of meters to kilometers. Local fog, drizzle, and conditions between buildings need ground observations; imagery alone is not enough.
- The CNN is a visual estimate. It should not override the measured forecast when confidence is low or inputs disagree.
- Cache a small cropped image and prediction rather than downloading full-resolution scenes on every animation frame.
- No people, faces, or crowd counts are needed for this feature.
