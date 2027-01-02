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

## Chinese fonts

From [google/fonts@ba5b6e5](https://github.com/google/fonts/tree/ba5b6e57f9ba58c967fbe54dafb5eaa12fcc77c9/ofl), in `public/fonts/v1/zh/`. They have 1 to 5 MB, so:

- There is only a WOFF2 file, which Node reads too. The functions would get too large with the TTF files.
- Browsers download one when a text uses it. The pickers show its name with the `-Preview` file, which has only those characters.

All have every common Simplified character (GB 2312), but not all have the Traditional ones (Big5).

| Folder | Version | Name and style | Traditional |
|---|---|---|---|
| `lxgw-marker-gothic` | 1.001 | 漫黑, marker pen | yes |
| `lxgw-wenkai` | 1.330 | 文楷, neat handwriting | yes |
| `wdxl-lubrifont` | 2.001 | 滑油字, retro poster | yes |
| `zcool-kuaile` | 2.001 | 快乐体, playful | no |
| `zcool-xiaowei` | 1.000 | 小薇体, elegant serif | no |
| `long-cang` | 2.001 | 龙藏体, light handwriting | no |
| `ma-shan-zheng` | 2.003 | 马善政楷书, brush | no |
| `zhi-mang-xing` | 2.001 | 志莽行书, flowing brush | no |

## Characters a font lacks

Every text falls back on two fonts, in this order, so that it looks the same on all devices and in exports from the server:

1. `public/fonts/v1/emoji/`: Noto Color Emoji 2.055, from [google/fonts@beac00e](https://github.com/google/fonts/tree/beac00e60be3fc036dcac3f79923dc9445c14547/ofl/notocoloremoji), without its `SVG` table. That holds the same drawings again, for browsers that can't show the others. Safari is one, and uses the emoji of the device.
2. 漫黑 (`lxgw-marker-gothic`), for Chinese in a Latin font and Traditional characters in a font without them.

`src/utils/fontCoverage.json` lists the characters of every font, so the app only loads the files a text needs, and can say when no font has a character. `build.py` writes it.

## Licences

Do not subset or change the files of the Latin fonts: Playfair Display, Lora and Dancing Script are reserved font names, which a modified version may not use.

## Changing fonts

1. Edit the sources in `build.py` and run `uv run fonts/build.py`.
2. When a file that has been released changes, use a new folder instead of `v1` in `build.py`, and the same name for `FONT_VERSION` in `src/utils/fonts.ts`. Browsers keep the old files forever. A changed width also changes line breaks, so prefer not to.
3. Add or update the entry in `FONT_FAMILIES` in `src/utils/fonts.ts`. The label of a Chinese font must be the same in `build.py`.
