# ImageStudio icon

Source: `render-icon.mjs` in this folder. It computes one frozen moment of the app's liquid colour field (the same domain-warped noise and inks as `src/renderer/src/components/shared/FluidField.tsx`) and lays a leaning sheet of frosted glass with a point of light on it: the picture on its own light, and the hotspot you click to change it.

Run `node design/assets/render-icon.mjs` from the repository root. It writes `resources/icon.png` (1024 × 1024 RGBA) and `resources/icon.ico` (16–256 px); the app's top bar uses the same PNG. `ICON_SHEET=<file.png> node design/assets/render-icon.mjs` writes a contact sheet of other moments of the field to choose from; the chosen one is `MOMENT` in the script.

Earlier artwork is kept as `icon-studio-original.png` and `icon-before-studio.png`.
