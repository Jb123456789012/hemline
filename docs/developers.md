# For developers

## Run it from the source

Download the code and double-click `start.bat`. The first start sets everything up, which takes a few minutes and about 1.5 GB of disk space. If Python 3.12 or newer, or Node.js 20 or newer, is missing, it offers to install it. After changing the code, open `start.bat` again; after changing the packages, run `install.bat`.

`.env` is optional. Copy `.env.example` to `.env` to pre-fill settings on the first launch.

```powershell
npm run dev:all
```

This starts both servers with auto-reload. To run the backend tests:

```powershell
cd backend; .venv\Scripts\python -m pip install -r requirements-dev.txt; .venv\Scripts\python -m pytest
```

- `backend/app`: FastAPI. `ai/router.py` handles provider, key and model rotation; `ai/rules.py` is the built-in stylist; `ai/lookbook.py` holds the outfits people compare and learns from their picks; `styling.py` gathers what a request for outfits needs; `pajamas.py` tells pajama tops from bottoms and picks some for a trip; `fit.py` compares sizes with someone's measurements; `condition.py` keeps track of stains and damage; `felt.py` reads how warm outfits were, which `ai/rules.py` uses to dress someone warmer or lighter; `bring_back.py` picks something forgotten or loved for the next free day; `buying.py` counts what a new item would add to a closet; `backs.py` keeps photos of the back of clothes; `share.py` packs the app for a friend; `comfyui_client.py`, `cloudflare.py`, `tryon.py` and `dress.py` run try-on; `comfy_setup.py` and `comfy_process.py` install and start ComfyUI.
- `backend/workflows`: the ComfyUI workflows.
- `backend/constraints.txt`: the package versions the app was tested with. Renew it with `pip freeze` after an update.
- `frontend/src`: the Next.js app, which passes `/api` and `/storage` requests to the backend on port 8765.

The version number and its list of changes are in `frontend/src/lib/releases.json`, newest first.

## How Hemline talks

Write the way you'd explain it to a friend. This goes for the app, the installers, the ReadMe and error messages.

- Use short, complete sentences and everyday words. Say what happens and what to do next.
- Talk to the person as "you", and call the app "Hemline".
- Use one name for each thing: outfit (not look), item or clothes (not piece), closet (not wardrobe), smooth out (not flatten), and computer (not PC, unless it's only about Windows).
- Start a button with what it does, such as "Save outfit".
- Skip clever headlines, slogans, metaphors and jokes. The line under the logo is the only slogan.
- In an error, say what went wrong and how to fix it. Don't blame anyone.

## Languages

People choose a language under **You > Language**, each for their own closet. Until they do, Hemline follows their device.

The English text in the code is also the key to its translation, so there's nothing to look up. Put every text people see through `t()`, or `plural()` when it has a count:

```tsx
t("Last worn {when}", { when })
plural(count, "{n} item", "{n} items")
```

- Always translate a whole sentence. Pieces that are put together don't work in most languages.
- When one English word needs two translations, add a hint after a line: `t("Worn|days in the past")`. English leaves the hint out.
- The names of clothes and colors are saved in English, because the outfit rules go by them. Use `garment()` and `colorWord()` from `lib/words.ts` to show them, and `words.py` in the backend.
- Release notes, the installers and the Windows and Mac menus are only in English.

`npm run languages` in `frontend` finds texts without a translation, and `tests/test_language.py` does the same for the backend.

To add a language, for example French:

1. Copy `frontend/src/lib/languages/es.json` and `backend/app/languages/es.json` to `fr.json` in the same folders, and translate the right side of each line. `names` has the clothes and colors, with their gender, and has to be the same in both files.
2. Add it to `FILES` and `LANGUAGES` in `frontend/src/lib/i18n.ts`, and to `IN_ENGLISH` in `backend/app/language.py`.
3. Run both checks, and look at every screen on a small phone. Many languages are longer than English.

In Spanish, Hemline says "tú" and uses words people know across Latin America and the US: outfit, prenda or ropa, clóset, alisar, computadora, probador, tenis, suéter, chaqueta. The rules above for short, everyday sentences count in every language.

## Publish a new version

1. Add the new version with its changes at the top of `frontend/src/lib/releases.json`. People see these lines in the app before they update.
2. Push to `main`.

`.github/workflows/setup.yml` does the rest. It builds Hemline on a clean Windows PC and a clean Mac at GitHub, installs it there, tries it with `windows/try.ps1` and `mac/try.sh`, which include an update and one that fails, and runs the backend tests. Windows and Mac are published separately: when everything passes on one, its files go on the Releases page, and every installed Hemline of that kind offers the version within a few hours. When something fails, those files aren't published. A push without a new version number publishes nothing, unless the Mac files are still missing.

GitHub often has no Mac free. The workflow then tries again every three hours and adds the Mac files to the same version, made from the same source. The app only offers a version that has files for its computer. The release `mac-download` always has the newest `Hemline.dmg`, because the newest version may not have one. `scripts/publish.sh` puts everything in place.

The repository has to be public. The app and the download link can't see the releases of a private one.

The outfit pictures in `frontend/public/looks` were made with an AI picture model, FLUX.1 [schnell]. No real people or brands are in them.

The fonts, Literata and Figtree, and Bodoni Moda for the name of the app, are included under the SIL Open Font License. The license texts are in `frontend/src/fonts`.

## The setup program

```powershell
powershell -ExecutionPolicy Bypass -File windows\build.ps1
```

This makes `dist\Hemline-Setup.exe`, and `dist\Hemline-update-1.zip` for the Update button. It needs Node.js, and Hemline has to be closed if it runs from the same folder. **You > Give it to a friend** hands this file over when it's there and matches the version.

- `windows/Setup.cs` installs: it downloads Node.js, Python and the background removal model from the addresses in `windows/downloads.txt`, checks each against its checksum, and installs the Python packages from PyPI. The app itself is inside the file, already built.
- `windows/Uninstall.cs` removes it again, by name and only what Hemline made. It's in `Hemline.exe` and in the setup file. `--uninstall --quiet` works without a window and keeps the clothes, and `--everything` deletes those too. On your own PC, only try it together with `--folder`.
- `windows/Tray.cs` is the hanger by the clock. It starts `scripts/run.mjs` and ends everything with it.
- Updates from inside the app: `backend/app/updates.py` looks at the Releases page, fetches `Hemline-update-1.zip` and checks it against GitHub's checksum. `Hemline.exe` then puts the files in place and starts the new version. If that doesn't start, or the PC is switched off halfway, it goes back to the version before.
- `Hemline.exe` itself stays the same in such an update. When a new version can't do without a change in `windows/`, raise `Edition` in `windows/Shared.cs`. The app then asks people to download the setup file again.
- The program goes to `%LOCALAPPDATA%\Programs\Hemline` and the data to `%LOCALAPPDATA%\Hemline`, so no administrator is needed. Only the firewall rule for phones asks for one.
- `Hemline-Setup.exe --folder C:\Some\Folder` installs a copy to try things with, without icons or changes to Windows. It uses the ports 3099 and 8799.
- `--quiet` installs without a window and writes to `setup.log` in the data folder.
- To try an update, set `HEMLINE_RELEASES` to the address of your own copy of GitHub's answer before you open `Hemline.exe`. `windows/try.ps1` shows how.

## The Mac app

```bash
bash mac/build.sh
```

This makes `dist/Hemline.dmg`, and `dist/Hemline-update-mac-1.zip` for the Update button. It needs a Mac with an Apple chip, Node.js and Apple's command line tools. Without a Mac, push to the branch `mac`: `.github/workflows/setup.yml` then builds and tries everything without publishing it, and `mac/try.sh` installs, uses, updates, breaks and removes it there.

- `mac/App.swift` is the hanger in the menu bar. It starts `scripts/run.mjs` and ends everything with it.
- `mac/Installer.swift` does the same work as `windows/Setup.cs`, at the first start and for updates, with the addresses in `mac/downloads.txt`.
- `mac/Removal.swift` removes it again. `Hemline --uninstall` works without a window and keeps the clothes, and `--everything` deletes those too.
- Everything is in `~/Library/Application Support/Hemline`: the program in `Program`, the clothes and the logs in `Wardrobe`.
- The app needs macOS 15, because of the opencv package, and an Apple chip, because of onnxruntime, numba and llvmlite.
- It's signed without an Apple account, so macOS blocks the first opening until someone presses **Open Anyway** in System Settings.
- `Hemline.app` itself stays the same in an update. When a new version can't do without a change in the Swift files, raise `edition` in `mac/Shared.swift`.

## Licenses of the parts

This project has no license of its own yet, so all rights are reserved.


Background removal uses BEN3 by Prama LLC, downloaded through [rembg](https://github.com/danielgatis/rembg). It is MIT-licensed, but its image encoder is under Meta's DINOv3 license, which bans military and weapons uses and must be included if you pass the model file on.
