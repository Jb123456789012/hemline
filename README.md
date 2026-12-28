<p align="center"><img src="docs/hemline.jpg" alt="Hemline on a phone: today's outfit for the weather, and the closet" width="820"></p>

# Hemline

**Scan it. Plan it. Wear it.** Hemline keeps track of your clothes and picks outfits for the weather. It runs on your own Windows PC or Mac, and you can use it on your phone. It's free, and there's no account to make.

<p align="center"><a href="https://github.com/Jb123456789012/hemline/releases/latest/download/Hemline-Setup.exe"><img src="docs/download.png" alt="Download Hemline for Windows" width="330"></a>&nbsp;&nbsp;<a href="https://github.com/Jb123456789012/hemline/releases/download/mac-download/Hemline.dmg"><img src="docs/download-mac.png" alt="Download Hemline for Mac" width="330"></a></p>

## Install it

It takes 5 to 10 minutes, and most of that is waiting. Follow the steps for [Windows](#on-windows) or [Mac](#on-a-mac).

### On Windows

You need Windows 10 or 11, an internet connection and about 3 GB of free space.

**1. Press Download for Windows above.** Then open **Hemline-Setup** in your Downloads folder.

Your browser may say that the file isn't commonly downloaded. In Edge, hover over the message, click the three dots and choose **Keep**. In Chrome, choose **Keep** or **Download anyway**.

**2. If a blue window says "Windows protected your PC",** press **More info**, then **Run anyway**. Windows shows this warning for small apps that haven't paid for a certificate.

<img src="docs/warning.png" alt="Drawing of the blue window: first press More info, then Run anyway" width="560">

**3. Press Install.** You can keep using your PC while it installs. At the end, Windows asks for permission so your phone can open Hemline. Choose **Yes**.

<img src="docs/setup.png" alt="The Hemline Setup window with its Install button" width="560">

**4. Press Open Hemline.** Enter your first name and city, and pick some outfits you like. Next time, open it with the hanger icon on your desktop.

### On a Mac

You need a Mac with an Apple chip (M1 or newer), macOS 15 or newer, an internet connection and about 2 GB of free space. To check yours, open the Apple menu and choose **About This Mac**.

**1. Press Download for Mac above.** Open **Hemline.dmg** in your Downloads folder and drag Hemline to Applications.

<img src="docs/mac-drag.png" alt="The opened download: drag the Hemline icon onto the Applications folder" width="480">

**2. Open Hemline in Applications.** The first time, your Mac says it couldn't check the app. That happens with any app whose developer doesn't pay for Apple's yearly membership. Press **Done**. Then open **System Settings > Privacy & Security**, scroll down and press **Open Anyway**. Your Mac will ask you to confirm and enter your Mac password.

<img src="docs/mac-warning.png" alt="Drawing of the two windows: first press Done, then Open Anyway under Privacy and Security" width="560">

Only do this for a file you downloaded from this page. **Open Anyway** disappears after about an hour. If you don't see it, open Hemline again.

**3. Press Install.** You can keep using your Mac while it installs.

<img src="docs/mac-setup.png" alt="The Hemline window on a Mac with its Install button" width="480">

**4. Set it up in your browser.** Enter your first name and city, and pick some outfits you like. Next time, open Hemline from Applications, or with the hanger icon at the top of your screen.

On a Mac, try-on shows a simple collage. Realistic try-on needs a Windows PC with a strong NVIDIA graphics card, or a free Cloudflare account that you connect yourself. See [the guide](docs/guide.md#realistic-try-on-without-a-strong-graphics-card).

### The quickest way to start

Choose **Start with basics** and tap the things you own, like a white T-shirt or blue jeans. You'll have your first outfits in about a minute, and you can add photos of your own clothes later.

## Put it on your phone

1. On the computer, open **You**, then **Open on your phone**.
2. Point your phone's camera at the square code and tap the link.
3. Add it to your Home Screen. On an iPhone, tap **Share**, then **View More**, then **Add to Home Screen**. If you don't see Share, tap the three dots first. On Android, tap the three dots, then **Add to Home screen**.

Your clothes are saved on your computer, so it has to be on and awake while you use the app. Your phone also has to be on the same Wi-Fi. To use it away from home, see [the guide](docs/guide.md#use-it-on-your-phone).

## Questions

**How do I close it?** On Windows, right-click the hanger icon by the clock and choose **Close Hemline**. If you don't see it, click the small arrow (^) next to the clock. You can also set Hemline to start with Windows from that menu. On a Mac, click the hanger icon at the top of the screen and choose **Close Hemline**.

**Who can see my clothes?** Your clothes are saved on your computer, not on a website. Anyone on your Wi-Fi can open Hemline until you set a password under **You > People and password**. If you turn on the free AI helper, photos of your clothes are sent to Google or another AI company so it can fill in the details. It's off until you set it up.

**Can we share one computer?** Yes. Add each person under **You > People and password**. Everyone gets their own closet.

**How do I get a new version?** You'll see a message on the **Today** page. Press **Update now** on your computer or phone. It takes about a minute, and you'll keep your clothes and photos. Hemline checks GitHub for new versions a few times a day, and doesn't send anything about you or your clothes.

**How do I remove it?** On the computer, open Hemline and go to **You > Remove Hemline**. There are other ways too:

- On Windows, open the Start menu, type **Uninstall Hemline** and press Enter. If it isn't there, open **Settings > Apps > Installed apps**, find Hemline and choose **Uninstall**.
- On a Mac, click the hanger icon at the top of the screen and choose **Remove Hemline**. Dragging the app to the Trash leaves about 2 GB of its files behind.

Hemline asks whether you want to keep your clothes and photos. If you'd rather delete them, you can save a copy first. It doesn't remove other programs, such as Tailscale or a ComfyUI you already had.

**What if it doesn't install or open?** Press **Try again** first. It picks up where it stopped. Restarting the computer often helps too. If your antivirus is checking the file, give it a minute.

**What if Windows blocks it and there's no "Run anyway"?** Some newer PCs have Smart App Control, which blocks apps it doesn't recognize. The only way around it is to turn off that protection for the whole PC. [Read what Microsoft says about it](https://support.microsoft.com/en-us/topic/what-is-smart-app-control-285ea03d-fa88-4d56-882e-6698afdb7003) before you decide.

## More

- [The full guide](docs/guide.md): trips, weekly plans, sharing outfits, the AI helper and try-on
- [For developers](docs/developers.md): the source code, how to build it, and licenses
