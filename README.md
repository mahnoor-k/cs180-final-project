# Berkeley Campus Walks

An interactive UC Berkeley campus walking game and indoor Wheeler Hall walkthrough, built for the CS 180 final project.

## Run the browser game

With Python 3 installed, run:

```sh
python3 ascii/browser/serve.py
```

The local server opens the game in your browser and starts the satellite weather refresh with it. On first launch, if the CV packages are missing, it installs them into a project-local environment in the background; the campus game opens while setup runs. You do not need to run a separate weather or model command. The first setup needs an internet connection. See [the project guide](ascii/README.md) for controls, floor plans, camera torso customization, and rebuilding details.
