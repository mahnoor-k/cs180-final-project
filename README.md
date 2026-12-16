# Berkeley in ASCII

An interactive UC Berkeley campus walking game and indoor Wheeler Hall walkthrough, built for the CS 180 final project.

## Run locally

Clone the repository:

```sh
git clone https://github.com/mahnoor-k/cs180-final-project.git
cd cs180-final-project
```

### Browser game

Use Python 3.12 to start the local server:

```sh
python3.12 ascii/browser/serve.py
```

On Windows, use `py -3.12 ascii/browser/serve.py`. The server opens the game in your browser and starts the satellite weather refresh. On first launch, it installs missing computer-vision packages into a project-local environment; this setup requires an internet connection. See [the project guide](ascii/README.md) for controls, floor plans, camera customization, and development details.

### Standalone Windows game

On x64 Windows with .NET Framework 4.8, run `ascii/out/Play.cmd` to play the native build offline. See [the project guide](ascii/README.md) for build instructions and gameplay details.
