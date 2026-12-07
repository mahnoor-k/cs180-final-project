"""Small CNN for classifying coarse Berkeley-area GOES infrared crops."""

from __future__ import annotations

if __package__:
    from .training_data import WEATHER_CLASSES
else:
    from training_data import WEATHER_CLASSES


def build_model():
    """Build a compact CNN with weather-class and cloud-cover output heads."""
    import tensorflow as tf

    inputs = tf.keras.Input(shape=(64, 64, 1), name="goes_ir")
    x = tf.keras.layers.Conv2D(8, 3, padding="same", activation="relu")(inputs)
    x = tf.keras.layers.MaxPooling2D()(x)
    x = tf.keras.layers.Conv2D(16, 3, padding="same", activation="relu")(x)
    x = tf.keras.layers.MaxPooling2D()(x)
    x = tf.keras.layers.Conv2D(24, 3, padding="same", activation="relu")(x)
    x = tf.keras.layers.GlobalAveragePooling2D()(x)
    x = tf.keras.layers.Dense(24, activation="relu")(x)
    class_output = tf.keras.layers.Dense(len(WEATHER_CLASSES), activation="softmax", name="weather_class")(x)
    cloud_output = tf.keras.layers.Dense(1, activation="sigmoid", name="cloud_cover")(x)
    model = tf.keras.Model(inputs=inputs, outputs={"weather_class": class_output, "cloud_cover": cloud_output})
    model.compile(
        optimizer=tf.keras.optimizers.Adam(learning_rate=0.001),
        loss={"weather_class": "sparse_categorical_crossentropy", "cloud_cover": "mean_squared_error"},
        loss_weights={"weather_class": 1.0, "cloud_cover": 0.4},
        metrics={"weather_class": ["accuracy"], "cloud_cover": [tf.keras.metrics.MeanAbsoluteError(name="mae")]},
    )
    return model
