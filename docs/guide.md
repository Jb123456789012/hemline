# Everything Hemline does

To install it, see the [front page](../README.md).

## Use it on your phone

Open **You > Open on your phone** on the computer and point the phone's camera at the code. If the page has a **Let my phone in** button instead, press that first.

**Away from home:** install [Tailscale](https://tailscale.com/download), which is free for personal use, on the computer and the phone, and sign in to the same account on both. A second code, **Anywhere**, then appears on that page.

**With its own icon:** open the link on the phone. In Safari, tap **Share**, then **View More**, then **Add to Home Screen**. In Chrome, tap the three dots, then **Add to Home screen**, then **Install**. The page shows these steps with their signs, for either kind of phone.

**With the guided camera:** phones only let a page use the camera live at a secure (HTTPS) address, and Tailscale can give the app one for free. Press **Turn on the secure address** on that page. The code under **Anywhere** then uses it. It's a new address, so sign in there once and add the icon again. On Android, the app then also opens without the browser's bars.

The button runs `tailscale serve` with a port that no other app uses. To undo it, look the port up with `tailscale serve status` and turn it off, for example:

```powershell
tailscale serve --https=10000 off
```

> Until you set a password, anyone who can reach the address can see every closet and photo and change settings, so keep it to networks you trust. Saved API keys are never shown in full.

## Share it

**With someone at home:** open **You > People and password**.

1. Press **Set a password**. Each device asks for it once. Choose one you don't use anywhere else, because the app's own address isn't encrypted on your Wi-Fi.
2. Press **Add a person**. Everyone gets their own closet, photos, looks and plans.
3. On their phone, scan the same code, enter the password and tap their name. The round button with an initial switches person later.

The password is for the whole app. Anyone who has it can open every wardrobe in it, so it isn't a way to keep one from another. The city, AI helper and try-on settings are shared. If you forget the password, right-click the hanger by the clock on the PC, or click it at the top of a Mac's screen, and choose **I forgot the password**. If you start the app with `start.bat`, close it and run `reset-password.bat` instead.

**With a friend who has their own computer:** open **You > Give it to a friend** and send them the file it downloads, or a link to the [front page](../README.md). It holds the app only, with none of your clothes, photos, keys or settings.

## Get started

New here? Open **You > How Hemline works** for a tour of about a minute. New people also get a short list of first steps on **Today**, which ticks itself off as they go. The cross puts it away.

## What it does

**Today** opens with the weather and your looks. Pick a mood, add your plans if you like, and press **Choose my looks**.

- The menu on a look (three dots) plans it for a day, changes its pieces, shares it as a picture or turns it down. The stylist learns from what you save, wear and turn down, and from the outfits you picked under **You > My style**.
- **Wear today** notes what you wore. Recently worn clothes are suggested less.
- **Try it on** shows the look on your own photo. **On you** and **Clothes** switch between the two pictures.
- **Mix and match** lets you swipe through your clothes, lock what you like and shuffle the rest. It says how well the pieces go together.

**Plan** has three parts:

- **Coming up:** press **Plan my week** and get a look for each day, matched to the forecast. Tap a day to change it.
- **Trips:** enter a place and dates. The app picks outfits for the weather there, reuses pieces to pack light, and makes a packing list you can tick off.
- **Worn:** a calendar of what you had on. Tap a day to fill it in.

**Add** takes photos of your clothes, or adds basics without one. A real photo can replace a drawing at any time.

**Closet** holds your clothes and saved looks.

- **Doesn't fit** holds the clothes that are left out because of your measurements (see **You** below). The button only shows when there are any.
- **In the wash** keeps an item out of new looks. **All clean** under the Wash filter brings everything back.
- **Insights** shows what you wear most, what is waiting for a turn, your colors, what it's all worth, and what each wear has cost you if you enter prices.
- **Edit details** on an item also keeps its material, what you paid, what it's worth today, and whether it was a gift and from whom. **Find** searches the material and the giver too.
- **What it's worth** is your own number if you enter one under **Worth today**. Otherwise it's a rough range for what the piece would sell for used, worked out on your computer from its type, brand, material and price. With an AI helper connected, a button under **Insights** asks it for better estimates. None of these are official appraisals, so ask an appraiser about anything valuable or for insurance.
- **Caring for it** on an item says how to wash, dry and store it, going by its material and type. The label inside the piece has the last word.
- **Build looks around it** on any item chooses outfits that include it.

**You** holds your style, your photos and the settings.

- **My style** asks whether to show women's clothes, men's or both, and shows only those. You get ten pairs of outfits, then three for a cold, a mild and a warm day. From your picks the stylist learns which styles, colors and pieces you like, and how warmly you dress at each temperature. These are leans, so nothing is ruled out. The first pairs show a bit of every style, and each later one depends on your picks so far. A pick counts for everything in that outfit, and the app works out which parts you keep choosing. **Pick a few more** sharpens the result, and **Anything you never wear?** is for firm rules.
- **My measurements** is optional. Fill in any of chest, waist, hips, inseam and shoe size, in inches or centimeters, and clothes that don't fit you right now stay out of searches, new looks, the week, trips and mix and match. Nothing is deleted. **What should be left out?** chooses between nothing, what clearly doesn't fit, and doubtful ones too.
  - The app compares your numbers with the size noted on each piece, using typical charts for women's and men's clothes. Brands differ, so open a piece and answer **Does it fit right now?** where it's wrong. Your answer counts for more than the size.
  - Clothes without a size, with a collar or children's size, and accessories are never left out by themselves.
  - Saved looks with such a piece move to the end, under **For another time**. Looks you had already planned stay in your plan.
  - The measurements stay on your computer and are never sent to the AI helper. A backup includes them.
- **Version** at the bottom says which version is running and what changed in each. If the files on the computer are newer, it asks you to restart the app.

Adding clothes and trying looks on carries on while you use other screens.

## Photos, cutouts and labels

- **Taking photos:** the guided camera finds the item, says what to change and takes the photo by itself once everything is right and still. **Auto** turns that off, and the round button always works. **Add its label** takes a close-up, so the AI helper can read the brand and size. Without the secure address, your phone's own camera opens, and the app checks the photo afterwards. All of this checking happens on the phone.
- **A good scan:** lay the item flat on a plain surface of another color, in good light, with the whole item in the frame. Hangers stay in the cutout. To catalog the brand and size, make sure the label is readable.
- **Cutouts** are made on your computer, about 5 seconds each on a fast PC. Gaps inside a garment, such as a missing stripe, are filled from the original photo. Nothing is invented, so a sleeve outside the frame stays missing, and the app warns you.
- **Redo cutout** on any closet item makes a new cutout from the original photo, which is always kept.
- **Save all** under Add puts every item the AI recognized without a warning in your closet at once. **Discard** and **Wear today** can be undone.
- **Turning pictures:** auto-tagging turns sideways items upright. The round arrows on a picture turn it by hand.
- **Flatten** straightens a top, bottom or outerwear item into a neat flat lay, so your closet looks uniform. The AI works out the shape, and the app bends your real photo to fit it. Then the AI smooths a copy, and the app takes only the crease repairs from it, so prints, stripes, labels and fabric stay the real ones. Faint creases can remain. It runs on your PC and needs ComfyUI, which the app sets up for you (see below). It takes about a minute per item on a 16 GB card. New clothes are flattened by themselves in the background, which pauses while you add clothes, choose looks or run a try-on. Turn this off under **You > Try-on and flattening**.
- Flattening works best on clothes laid on the floor with the sleeves or legs spread out. Clothes on a hanger usually can't be straightened, and the app then keeps your photo. Tap **My photo** on an item to switch back, or **Reflatten** for another try. Brand and size are always read from the original photo.
- **Words and graphics:** the AI writes down the words on an item and what its picture or logo shows, such as a band, film or team. The words become part of the name, like "Route 66" T-Shirt, and both can be changed under **Edit details**. **Closet > Find** searches them along with the brand, color and notes, and forgives a small typing mistake. For clothes added before version 1.6, **Read them** in the same place looks at all of them once, with one or two AI requests per item.
- **Read text** on an item fills in an empty brand, size, words and graphic. The AI reads labels and words twice, and only matching answers are saved. Ornate lettering can still be misread, so check it before saving.

## How AI requests are routed

When no provider answers, the built-in stylist steps in. It works from fixed rules about color, warmth, occasion and your style, on your computer. Providers are tried in the order set under **You > AI helper > Other providers**: Gemini, then OpenRouter, then your local model by default.

- **Several keys:** add as many as you like, or paste a comma-separated list. When one hits its rate limit the next takes over, and the limited key rests until it can be used again. Limits usually apply to the whole account or project, so several keys from one account may share one limit. Check each provider's terms on using multiple accounts.
- **Several models:** OpenRouter moves down your list of free models when one is busy. Only model names ending in `:free` are accepted, so the app can't spend money there.
- **Gemini is free only while billing is off** for that key's Google Cloud project.
- **Local model:** leave the model name empty to use whichever is loaded, or the smallest one that can see images.

**LM Studio or Ollama** needs no key. In LM Studio, open the Developer tab, start the server and download a model that can see images.

### Privacy

Cloud providers receive the cut-out picture of each garment, with close-ups of it, and a text list of your clothes, along with what your outfit picks say about your style, the weather and any plans you type. If you ask for estimates, they receive the type, brand, material, size, printed words, price and number of wears of each piece, without pictures, notes or who gave it to you. If background removal fails, they receive the full photo, and the app tells you when that happens. Free tiers may use requests to improve their products. Your own photos and try-on images are only sent to the ComfyUI address in Settings, and to Cloudflare if you turn that on (see below). For full privacy, turn off both cloud providers.

## ComfyUI: flattening and photorealistic try-on (optional)

ComfyUI is a free program that draws pictures on your own graphics card. The **Collage** preview works without it.

To set it up, open **You > Try-on and flattening** and press **Set up ComfyUI**. You can press it from your phone.

- **You need** Windows and an NVIDIA card with at least 8 GB of memory. It was tested on 16 GB, and smaller cards will be slower.
- **A new install** downloads 25.5 GB and uses about 33 GB of disk space, in the app's `comfyui` folder. **Pause** keeps what has been downloaded, and **Continue setup** picks up from there.
- **If you already have ComfyUI,** the app finds it and adds only what's missing. It looks at the address in Settings, then in the usual folders. If ComfyUI is open while an add-on is installed, close it once so it can load the add-on.
- **Afterwards,** the app starts ComfyUI when you flatten or try something on, which adds about 20 seconds the first time. It stops that copy when the app closes, and never closes a ComfyUI that you opened yourself.

For try-ons, also add a full-body photo of yourself under **You > My photos**. A try-on takes about half a minute per item on a 16 GB card, and a minute for shoes. An outfit with three visible items takes a little over two minutes. The app unloads LM Studio and Ollama models before each render, and never runs a local model and a render at the same time. Close games and other GPU apps too.

If something goes wrong, look in `data/comfyui-setup.log` and `data/comfyui.log`.

### What gets installed

The official ComfyUI portable build, the [ComfyUI-GGUF](https://github.com/city96/ComfyUI-GGUF) add-on, and these files under `ComfyUI/models`. Every model is checked against a known checksum after it downloads.

| Folder | File |
| --- | --- |
| `unet` | `Qwen-Image-Edit-2509-Q4_K_M.gguf` |
| `text_encoders` | `qwen_2.5_vl_7b_fp8_scaled.safetensors` |
| `vae` | `qwen_image_vae.safetensors` |
| `loras` | `Qwen-Image-Edit-2509-Lightning-4steps-V1.0-bf16.safetensors` |

The try-on puts on one item at a time, going by its full-size picture, and does shoes in a close-up. Only the changed clothes are copied into your photo, so your face and the background stay as they are. The AI still draws the clothes, so fine texture and small details can differ, and a bit of your own shoes can show at the edge. A top under a closed jacket, such as a half-zip, is left out. Run it again for another version. You can close it while it works. The outfit shows the progress, and a message tells you when it's ready.

The two models below are alternatives under **Advanced**. You set those up yourself.

### CatVTON

Fits tops, bottoms and outerwear one at a time. Shoes and accessories are left out. Install [Comfyui-CatVTON](https://github.com/pzc163/Comfyui-CatVTON) by following its README. Its models download on the first render.

It depends on Detectron2 and DensePose, and its ready-made Windows builds cover only Python 3.10 and 3.11. Current portable ComfyUI versions use a newer Python, so you may need a separate ComfyUI install for it.

### Leffa

Works like CatVTON and needs three node packs: [Comfyui_leffa](https://github.com/StartHua/Comfyui_leffa), Comfyui-CatVTON for the clothing mask, and [comfyui_controlnet_aux](https://github.com/Fannovel16/comfyui_controlnet_aux) for the pose. The Python limit above applies here too.

CatVTON's license allows non-commercial use only, and the Leffa workflow here uses CatVTON for its clothing mask.

### Your own workflow

1. In ComfyUI, title one **Load Image** node `Person` and the other `Garment`. End with a **Save Image** node.
2. Export with **Export (API)** and upload the file under **Advanced**.

Titles run the workflow once per garment. For more control, type placeholders into the exported file:

| Placeholder | Replaced with |
| --- | --- |
| `{{person_image}}` | Your reference photo |
| `{{garment_image}}` | One garment; the workflow runs once for each |
| `{{outfit_image}}` | All garments on one sheet; the workflow runs once |
| `{{cloth_type}}` | `upper`, `lower` or `overall` |
| `{{garment_description}}`, `{{outfit_description}}` | Text such as `navy oxford shirt` |
| `{{seed}}` | A new random number |

## Realistic try-on without a strong graphics card

Cloudflare can draw the try-on instead of your own graphics card. It works on any computer that runs Hemline, also a Mac, and it's off until you turn it on.

**What it sends:** each time someone tries a look on, the photo of that person and pictures of the clothes go to Cloudflare. It counts for everyone who uses this Hemline. Cloudflare [says](https://developers.cloudflare.com/workers-ai/platform/data-usage/) it doesn't keep them or train AI with them. Nothing is sent until a try-on starts.

1. Make a free account at Cloudflare. It needs no card. Stay on the free plan, so it can't cost anything.
2. Open **You > Try-on and flattening** and press **Set up Cloudflare**. The app shows where to find the account ID and how to make the token.

The free amount is enough for about 20 looks a day and starts again at midnight UTC. The pictures are a little less sharp than those from a strong graphics card. **Disconnect** removes the account from Hemline. Smoothing out clothes still needs ComfyUI.

## Your data

Hemline Setup keeps your things in the folder `%LOCALAPPDATA%\Hemline`, apart from the program. If you start the app with `start.bat`, they are in the app's own folder.

| Path | Contents |
| --- | --- |
| `data/wardrobe.db` | Clothes, looks, plans and settings, with API keys encrypted |
| `data/secret.key` | The key that decrypts them |
| `storage/` | Photos, cutouts and try-on images |

**You > Backup** saves everyone's clothes, photos, looks and plans to one file, and brings them back on this computer or another, also from Windows to a Mac. AI keys and the shared password stay out of it. The file holds personal photos, so keep it somewhere private. Before a restore, the app keeps a copy of the current database in `data/backups`.

## Troubleshooting

- **"Another program is in the way" or "Port 3000 is in use":** another program is using it. Close that program, or restart the computer.
- **The phone can't connect:** check that both devices are on the same network, and that **Use it on my phone** is on in the menu of the hanger by the clock. With `start.bat`, Windows Firewall has to allow Node.js.
- **Local tagging is slow or fails:** the first request loads the model. A model that can see images and fits in your free VRAM works best.
- **A cloud model stopped working:** free models change often. Pick another from the suggestions under **You > AI helper > Other providers**.
