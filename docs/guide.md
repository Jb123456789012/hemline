# Hemline guide

To install it, see the [front page](../README.md).

## Use it on your phone

Open **You > Open on your phone** on the computer and point the phone's camera at the code. If the page has an **Allow my phone** button instead, press that first.

**Away from home:** install [Tailscale](https://tailscale.com/download), which is free for personal use, on the computer and the phone, and sign in to the same account on both. A second code, **Anywhere**, then appears on that page.

**Add it to your Home Screen:** open the link on the phone. In Safari, tap **Share**, then **View More**, then **Add to Home Screen**. In Chrome, tap the three dots, then **Add to Home screen**, then **Install**. The page shows these steps with pictures of the buttons, for iPhone and Android.

**With the guided camera:** phones only allow this on a secure (HTTPS) address, which you can get for free with Tailscale. Press **Turn on the secure address** on that page. The code under **Anywhere** then uses it. It's a new address, so sign in there once and add the icon again. On Android, the app then also opens without the browser's bars.

The button runs `tailscale serve` with a port that no other app uses. To undo it, look the port up with `tailscale serve status` and turn it off, for example:

```powershell
tailscale serve --https=10000 off
```

> Until you set a password, anyone who can reach the address can see every closet and photo and change settings, so keep it to networks you trust. Saved API keys are never shown in full.

## Share it with others

**With someone at home:** open **You > People and password**.

1. Press **Set a password**. Each device asks for it once. Choose one you don't use anywhere else, because the app's own address isn't encrypted on your Wi-Fi.
2. Press **Add a person**. Everyone gets their own closet, photos, outfits and plans.
3. On their phone, scan the same code, enter the password and tap their name. To switch to someone else later, tap the round button with an initial.

The password is for the whole app. Anyone who has it can open everyone's closet, so it doesn't keep anything private between you. The city, AI helper and try-on settings are shared. If you forget the password, right-click the hanger icon by the clock on a PC, or click it at the top of the screen on a Mac, and choose **I forgot the password**. If you start the app with `start.bat`, close it and run `reset-password.bat` instead.

**With a friend who has their own computer:** open **You > Give it to a friend** and send them the file it downloads, or a link to the [front page](../README.md). It's only the app, without your clothes, photos, keys or settings.

## Get started

New here? Open **You > How Hemline works** for a one-minute tour. New people also get a short list of first steps on **Today**. Tap the X to hide it.

## What it does

**Today** shows the weather and your outfits. Pick a mood, add your plans if you like, and press **Pick my outfits**.

- Tap the three dots on an outfit to plan it for a day, edit it, share it as a picture or say it's not for you. Hemline learns from what you save, wear and say no to, and from the outfits you picked under **You > My style**.
- **Wear today** keeps track of what you wore. You'll see those clothes less for a while.
- **How was today's outfit?** appears at the top in the evening, or the next morning, if you marked something as worn. Tap **Too cold**, **Just right** or **Too warm**, and **Loved it** if you did. Hemline compares your answer with the weather that day, so it needs your city. After "too cold", outfits for days with similar weather get a bit warmer. You can answer for any earlier day, or change an answer, under **Plan > Worn**.
- **You haven't worn...** at the bottom shows an item you haven't worn for at least six weeks, in an outfit for the next day without a plan. Some days it's an outfit you loved a few weeks ago instead. **Plan for tomorrow** puts it in your plan, and **Not now** hides that one for a month. You need at least eight items, and you'll see one a day at most.
- **Try it on** shows the outfit on your own photo. **On you** and **Clothes** switch between the two pictures.
- **Mix and match** has a rack each for hats, tops, bottoms and shoes. Swipe them, and what stops in the middle is your outfit. You can add a layer or an accessory, lock what you like and shuffle the rest. It also tells you how well the clothes go together.

**Plan** has three parts:

- **Coming up:** press **Plan my week** to get an outfit for each day, matched to the forecast. Tap a day to change it.
- **Trips:** enter a place and dates. Hemline picks outfits for the weather there, reuses clothes so you can pack light, and makes a packing list you can check off. If you have pajamas in your closet, it packs some for the nights. **Change pajamas** lets you pick others. **Edit details** changes the name, place, dates or plans of a trip. Your outfits and what you've packed stay, unless you ask for new outfits. If you add days, they get outfits too, and if you take days off, their outfits are removed.
- **Worn:** a calendar of what you wore. Tap a day to add to it.

**Add** takes photos of your clothes, or adds basics without one. You can replace a drawing with a real photo at any time.

- **Thinking of buying something?** tells you if it's worth it. Take a photo of it in the store, or choose what it is and its color. You'll see how many new outfits it would give you, what it goes with, and whether you already own something like it. The photo isn't kept. An outfit here means a top with a bottom, or a dress. Shoes and jackets count the outfits that nothing you own goes well with yet.

**Closet** has your clothes and saved outfits. Your clothes hang close together on a rack, sorted by kind and then by color. Swipe to slide through them, drag along the color strip, or tap a kind to go straight to it. Tap the item in the middle to open it, or press **Make an outfit** to start one with it. The button next to **Find** switches to tiles, and each device remembers which one you chose.

- **Doesn't fit** shows the clothes that are left out because of your measurements (see **You** below). You only see this button when there are any.
- **Pajamas** are only for trips. Hemline puts them on your packing list and leaves them out of outfits. If you use something for both, file it under tops or bottoms instead.
- **In the wash** keeps an item out of new outfits. **Mark all clean** under the Wash filter brings everything back.
- **Insights** shows what you wear most, what you haven't worn in a while, what to buy and what to skip, your colors, what your closet is worth and, if you enter prices, what each wear has cost you.
- **An item's page** has its picture, the buttons you use most and its details. Fit, condition, care tips and what to do when you're done with it are folded up below that. Each line says how things stand, and you tap it to open it.
- **Edit details** on an item is where you add its material, what you paid, what it's worth today, and whether it was a gift and who gave it to you. **Find** can search by material and by who gave it to you.
- **What it's worth** is your own number if you enter one under **Worth today**. Otherwise it's a rough range for what the item would sell for used, worked out on your computer from its type, brand, material and price. With an AI helper connected, a button under **Insights** asks it for better estimates. None of these are official appraisals, so ask an appraiser about anything valuable or for insurance.
- **Get a spreadsheet** under **Insights**, or **Closet spreadsheet** under **You**, gives you an Excel file with one row for each item: brand, size, color, material, what you paid, what it's worth, gifts, how often you wore it and your notes. It opens in Excel, Numbers and Google Sheets. It has only your own closet in it, without photos.
- **Care tips** on an item tell you how to wash, dry and store it, based on its material and type. If the care label says something else, follow the label.
- **Condition** on an item is where stains and damage go. **Check the photo** has the AI helper look for them, **Photo of a spot** has it look at a close-up, and **Add a flaw** lets you write one down yourself. For each flaw, Hemline tells you how to fix it, and whether the item is worth fixing or better sold, donated or recycled. The AI can miss small or faint spots, and it only sees what's in the photo. If it's wrong, press **Not a flaw** and it won't bring that up again until you change the photo.
- **Sell it**, **Donate it** and **Recycle it**, under **Done with it?** on an item, put it on a list under **You > Clear out**. It stays in your closet but is left out of new outfits.
- **Get outfits with this** on any item picks outfits that include it.

**You** has your style, your photos and the settings.

- **My style** asks whether to show women's clothes, men's or both, and shows only those. You get ten pairs of outfits, then three for a cold, a mild and a warm day. From your picks, Hemline learns which styles, colors and clothes you like, and how warmly you dress at each temperature. It won't rule anything out completely. The first pairs show a bit of every style, and each later one depends on your picks so far. A pick counts for everything in that outfit, and the app works out which parts you keep choosing. **Pick a few more** makes the result more accurate, and **Anything you never wear?** is for things you want to rule out.
- **My measurements** is optional. Fill in any of chest, waist, hips, inseam and shoe size, in inches or centimeters, and clothes that don't fit you right now stay out of searches, new outfits, your week, trips and mix and match. Nothing is deleted. *Under **What do you want to leave out?** you can choose nothing, only what doesn't fit, or anything that might not fit.
  - Hemline compares your measurements with the size of each item, using typical charts for women's and men's clothes. Brands vary, so if one is wrong, open the item and answer **Does it fit right now?** Your answer counts more than the size.
  - Clothes without a size, with a collar or children's size, and accessories are never left out automatically.
  - Saved outfits with clothes that don't fit move to the end, under **Outfits that don't fit right now**. Outfits you've already planned stay in your plan.
  - The measurements stay on your computer and are never sent to the AI helper. A backup includes them.
- **Clear out** checks all your clothes for stains and damage, and shows what's worth fixing and what you could let go: clothes that don't fit, that you haven't worn in a year or that are too damaged. If you own three or more of the same kind and color, it points out the ones you haven't worn in six months.
  - **What haven't you worn in a year?** is there because Hemline only knows what you wore since you started using it. Tap those clothes, and each one gets a suggestion to sell, donate or recycle it. **Keep** hides an item from these suggestions for a year.
  - **Listing** writes the title and description for something you want to sell, with its flaws, and suggests a price. It also gives you a photo on a white background. Copy the text and photo to eBay, Facebook Marketplace, Poshmark or Vinted. Hemline doesn't post anything for you, and the price is a rough guess, so look at what similar items sold for.
  - Press **Sold**, **Donated** or **Recycled** when an item is gone. It leaves your closet and your saved outfits, but stays in the calendar of what you wore. **Bring back** undoes it. The page also adds up what you made.
- **Version** at the bottom shows which version you have and what changed in each one. If there's a newer version on the computer, it asks you to restart the app.

You can use other screens while Hemline adds clothes or works on a try-on.

## Photos and labels

- **Taking photos:** the guided camera finds the item, tells you what to fix and takes the photo once the item is in view. You don't have to hold perfectly still, and if you keep holding the phone there, it takes the photo even when something small isn't ideal. You can turn off **Auto** and use the round button instead. **Add label** takes a close-up, so the AI helper can read the brand and size. Without the secure address, your phone's own camera opens, and the app only stops you if a photo is very dark or blurry. All of this checking happens on the phone.
- **The back:** you can add a photo of the back too, but you never have to. Tap **Add back** in the camera and turn the item over, or tap **Add the back** on the Add screen or on an item in your closet. If you uploaded the front and back together, choose the other photo there. An item with a back has **Front** and **Back** under its picture. Outfits and Try-on use the front.
- **A good scan:** lay the item flat on a plain surface in a different color, in good light, with the whole item in the photo. Hangers won't be removed. If you want the brand and size filled in, make sure the label is readable.
- **Background removal** happens on your computer and takes about 5 seconds per photo on a fast PC. Gaps inside a garment, such as a missing stripe, are filled from the original photo. Nothing is made up, so if a sleeve is outside the photo it stays missing, and Hemline warns you.
- **Redo background** on an item removes the background again from your original photo, which is always kept.
- **Save all** under Add puts every item the AI recognized without a warning in your closet at once. **Discard** and **Wear today** can be undone.
- **Turning photos:** filling in the details with AI also turns sideways items upright. You can also use the round arrows on a photo.
- **Smooth out** straightens a top, bottom, outerwear item or single pajama piece and removes creases, so the photos in your closet match. The AI works out the shape, and the app bends your real photo to fit it. Then the AI smooths a copy, and the app takes only the crease repairs from it, so prints, stripes, labels and fabric stay the real ones. Faint creases can remain. It runs on your PC and needs ComfyUI, which the app sets up for you (see below). It takes about a minute per item on a 16 GB card. New clothes are smoothed out automatically in the background. This pauses while you add clothes, pick outfits or run a try-on. You can turn it off under **You > Try-on and smoothing**.
- This works best with clothes laid on the floor with the sleeves or legs spread out. Clothes on a hanger usually can't be straightened, and the app then keeps your photo. Tap **My photo** on an item to switch back, or **Smooth again** to try again. Brand and size are always read from the original photo.
- **Words and graphics:** the AI writes down the words on an item and what its picture or logo shows, such as a band, film or team. The words become part of the name, like "Route 66" T-Shirt, and both can be changed under **Edit details**. **Closet > Find** searches them along with the brand, color and notes, and forgives a small typing mistake. For clothes added before version 1.6, **Check them** in the same place reads all of them once, with one or two AI requests per item.
- **Read text** on an item fills in an empty brand, size, words and graphic. The AI reads labels and words twice, and only matching answers are saved. Ornate lettering can still be misread, so check it before saving.

## How AI requests are routed

When no provider answers, the built-in stylist steps in. It runs on your computer and uses rules about color, warmth, occasion and your style. Providers are tried in the order set under **You > AI helper > Other providers**: Gemini, then OpenRouter, then your local model by default.

- **Several keys:** add as many as you like, or paste a comma-separated list. When one hits its rate limit the next takes over, and the limited key rests until it can be used again. Limits usually apply to the whole account or project, so several keys from one account may share one limit. Check each provider's terms on using multiple accounts.
- **Several models:** OpenRouter moves down your list of free models when one is busy. Only model names ending in `:free` are accepted, so the app can't spend money there.
- **Gemini is free only while billing is off** for that key's Google Cloud project.
- **Local model:** leave the model name empty to use whichever is loaded, or the smallest one that can see images.

**LM Studio or Ollama** needs no key. In LM Studio, open the Developer tab, start the server and download a model that can see images.

### Privacy

Cloud providers receive the cut-out picture of each garment, with close-ups of it, and a text list of your clothes, along with what your outfit picks say about your style, the weather and any plans you type. If you ask for estimates, they receive the type, brand, material, size, printed words, price and number of wears of each piece, without pictures, notes or who gave it to you. If you check an item for stains and damage, they receive its picture and close-ups with its type, color, material and print. A **Photo of a spot** is sent as you took it, including what's behind the item, and isn't kept. If background removal fails, they receive the full photo, and the app tells you when that happens. Free tiers may use requests to improve their products. Your own photos and try-on images are only sent to the ComfyUI address in Settings, and to Cloudflare if you turn that on (see below). For full privacy, turn off both cloud providers.

## ComfyUI: smoothing out photos and realistic try-on (optional)

ComfyUI is a free program that draws pictures on your own graphics card. The **Collage** preview works without it.

To set it up, open **You > Try-on and smoothing** and press **Set up ComfyUI**. You can press it from your phone.

- **You need** Windows and an NVIDIA card with at least 8 GB of memory. It was tested on 16 GB, and smaller cards will be slower.
- **A new install** downloads 25.5 GB and uses about 33 GB of disk space, in the app's `comfyui` folder. **Pause** keeps what has been downloaded, and **Continue setup** picks up from there.
- **If you already have ComfyUI,** the app finds it and adds only what's missing. It looks at the address in Settings, then in the usual folders. If ComfyUI is open while an add-on is installed, close it once so it can load the add-on.
- **Afterwards,** Hemline starts ComfyUI when you smooth out a photo or try something on, which adds about 20 seconds the first time. If ComfyUI closes or crashes halfway, Hemline starts it again and carries on, so you don't have to go to your computer. It stops that copy when the app closes, and never closes a ComfyUI that you opened yourself.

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

The try-on puts on one item at a time, going by its full-size picture, and does shoes in a close-up. Only the changed clothes are copied into your photo, so your face and the background stay as they are. The AI still draws the clothes, so fine texture and small details can differ, and a bit of your own shoes can show at the edge. A top under a closed jacket, such as a half-zip, is left out. Run it again for another version. You can close it while it works. You'll see the progress on the outfit and get a message when it's ready.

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

Cloudflare can make the try-on picture instead of your own graphics card. This works on any computer that runs Hemline, including a Mac. It's off until you turn it on.

**What it sends:** each time someone tries on an outfit, their photo and pictures of the clothes are sent to Cloudflare. This applies to everyone who uses this Hemline. Cloudflare [says](https://developers.cloudflare.com/workers-ai/platform/data-usage/) it doesn't keep them or train AI with them. Nothing is sent until a try-on starts.

1. Make a free account at Cloudflare. You don't need a credit card. Stay on the free plan so it can't cost anything.
2. Open **You > Try-on and smoothing** and press **Set up Cloudflare**. The app shows where to find the account ID and how to make the token.

The free plan is enough for about 20 outfits a day and resets at midnight UTC. The pictures are a little less sharp than those from a strong graphics card. **Disconnect** removes the account from Hemline. Smoothing out clothes still needs ComfyUI.

## Your data

Hemline Setup keeps your things in the folder `%LOCALAPPDATA%\Hemline`, apart from the program. If you start the app with `start.bat`, they are in the app's own folder.

| Path | Contents |
| --- | --- |
| `data/wardrobe.db` | Clothes, outfits, plans and settings, with API keys encrypted |
| `data/secret.key` | The key that decrypts them |
| `storage/` | Photos, cutouts and try-on images |

**You > Backup** saves everyone's clothes, photos, outfits and plans in one file. You can restore it on this computer or another one, and move between Windows and Mac. It doesn't include AI keys or the shared password. The file has personal photos in it, so keep it somewhere private. Before a restore, the app keeps a copy of the current database in `data/backups`.

## Troubleshooting

- **"Another program is using the same address" or "Port 3000 is in use":** another program is using it. Close that program, or restart the computer.
- **The phone can't connect:** check that both devices are on the same network, and that **Use it on my phone** is on in the menu of the hanger icon by the clock. With `start.bat`, Windows Firewall has to allow Node.js.
- **Local tagging is slow or fails:** the first request loads the model. A model that can see images and fits in your free VRAM works best.
- **A cloud model stopped working:** free models change often. Pick another from the suggestions under **You > AI helper > Other providers**.
