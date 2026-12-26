# SHIELD-X v1.0 — Counter-UAS Concept Demonstrator

A browser-based, software-only prototype for presenting a portable drone-detection and airspace-awareness concept.

## Features

- Command-style overview dashboard
- Animated radar-style plot using fictional contacts
- Simulated contact generation and scan refresh
- Track classification labels: Friendly, Unknown, Elevated
- Track search and assessment filter
- Operator review workflow
- Local event/audit log
- CSV export of simulated tracks
- System-status page showing connected and unconnected modules
- Responsive layout for desktop and mobile browsers

## Run in VS Code

1. Extract the `shield-x-v1` folder.
2. Open the folder in Visual Studio Code.
3. Open `index.html` in a browser, or install the VS Code **Live Server** extension and choose **Open with Live Server**.
4. No Node.js installation, API key, database, or internet connection is required.

## Project structure

```text
shield-x-v1/
├── index.html
├── README.md
└── src/
    ├── app.js
    └── styles.css
```

## Important scope boundary

This version is a presentation prototype only. All contacts and sensor data are generated locally and are fictional. It does not connect to physical RF receivers, cameras, aircraft, drones, networks, GPS feeds, or countermeasure hardware. It cannot detect real targets or transmit, jam, spoof, hack, take control of, or interfere with any device.

Any future sensor integration would need to be separately designed, legally authorized, safety-reviewed, and validated. Any defensive response must remain under appropriate human and institutional authorization.
