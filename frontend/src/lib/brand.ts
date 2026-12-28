import { later } from "./i18n";

/** What the app is called. The Windows and Mac files and the backend say it too: search the project for it. */
export const NAME = "Hemline";
export const LINE = later("Scan it. Plan it. Wear it.");
export const ABOUT = "Your closet, a daily stylist and virtual try-on, running on your own computer.";
/** The page with the downloads for Windows and Mac. */
export const DOWNLOAD_PAGE = "https://github.com/Jb123456789012/hemline#install-it";
/** The page where people can give something, such as https://ko-fi.com/name. The button shows once this is filled in. */
export const DONATE: string = "https://ko-fi.com/jb123456789012";

/**
 * A hanger drawn like a letter of the headline font: one thick arm, thin strokes and a ball at the hook.
 * It fills a box of 100 by 86. The smaller it's shown, the heavier the thin strokes have to be.
 */
export const HANGER = {
  large: "M35.8 17.5C35.8 8 42 2 51.5 2C60.5 2 66 8 66 16.5C66 27 52.5 28 51.3 44H48.8C48.8 30 56.4 26 56.4 16.5C56.4 8.5 55 3.9 50 3.9C43.5 3.9 37.7 9.5 37.7 17.5ZM35.8 18.1a4.7 4.7 0 1 1 9.4 0a4.7 4.7 0 1 1 -9.4 0ZM50 40L99 84H1ZM44.2 47.7L6 82.1H82.5Z",
  medium: "M36 17.5C36 8 42 2 51.5 2C60.5 2 66 8 66 16.5C66 27 53.2 28 52 44H48.1C48.1 30 55.4 26 55.4 16.5C55.4 8.5 55 5.3 50 5.3C43.5 5.3 39.3 9.5 39.3 17.5ZM36 18.1a5.6 5.6 0 1 1 11.2 0a5.6 5.6 0 1 1 -11.2 0ZM50 40L99 84H1ZM44.5 49.3L9.6 80.7H79.5Z",
  small: "M36.3 17.5C36.3 8 42 2 51.5 2C60.5 2 66 8 66 16.5C66 27 54.2 28 53 44H47C47 30 54 26 54 16.5C54 8.5 55 7.4 50 7.4C43.5 7.4 41.7 9.5 41.7 17.5ZM36.3 18.1a6.6 6.6 0 1 1 13.2 0a6.6 6.6 0 1 1 -13.2 0ZM50 40L99 84H1ZM45.1 51.7L15.1 78.6H75Z",
};
