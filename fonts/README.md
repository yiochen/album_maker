# Fonts

The fonts that album text can use. All are licensed under the SIL Open Font License 1.1; each folder has its licence.

- `fonts/<family>/*.ttf`: static files exactly as published by each project, for rendering in Node.
- `public/fonts/v1/<family>/*.woff2`: the same fonts repackaged for browsers.

| Folder | Version | Source | Replaces |
|---|---|---|---|
| `inter` | 4.001 (release 4.1) | [rsms/inter](https://github.com/rsms/inter/releases/tag/v4.1) | |
| `arimo` | 1.33 | [googlefonts/arimo@4a6255f](https://github.com/googlefonts/arimo/tree/4a6255f269916ae7ad3fc2706b0935e7621396b8) | Arial, Helvetica |
| `tinos` | 1.340 | [googlefonts/tinos@3b4482a](https://github.com/googlefonts/tinos/tree/3b4482a99b80ea5fc75f187b1be3120a3f5905b3) | Times New Roman |
| `cousine` | 1.241 | [googlefonts/cousine@c0fbdb4](https://github.com/googlefonts/cousine/tree/c0fbdb438443968c884a5c13f5f9bee916a7f89b) | Courier New |
| `gelasio` | 1.008 | [SorkinType/Gelasio@9228e69](https://github.com/SorkinType/Gelasio/tree/9228e69b160d79f33950e026293f6e13ba9780d0) | Georgia |
| `playfair-display` | 1.203 | [clauseggers/Playfair-Display@e9c6c4f](https://github.com/clauseggers/Playfair-Display/tree/e9c6c4f96e929d6b39cf13d8349816c4424e4254) | |
| `lora` | 3.021 | [cyrealtype/Lora-Cyrillic v3.021](https://github.com/cyrealtype/Lora-Cyrillic/releases/tag/v3.021) | |
| `dancing-script` | 2.001 | [googlefonts/DancingScript@291f87c](https://github.com/googlefonts/DancingScript/tree/291f87c05206179b6bfd53735a5638b5cc84e3b3) | |
| `caveat` | 2.000 | [googlefonts/caveat@59745e8](https://github.com/googlefonts/caveat/tree/59745e818ef7973e11e70cb1358d0e902b56c5fc) | |

Do not subset or change the files: Playfair Display, Lora and Dancing Script are reserved font names, which a modified version may not use.

## Changing fonts

1. Edit the sources in `build.py` and run `uv run fonts/build.py`.
2. When a file that has been released changes, use a new folder instead of `v1` in `build.py`, and the same name for `FONT_VERSION` in `src/utils/fonts.ts`. Browsers keep the old files forever. A changed width also changes line breaks, so prefer not to.
3. Add or update the entry in `FONT_FAMILIES` in `src/utils/fonts.ts`.
