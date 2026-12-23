import { openBrowserAsync, WebBrowserResultType } from "expo-web-browser";

export async function openSignInBrowser(url: string) {
  return (await openBrowserAsync(url)).type === WebBrowserResultType.OPENED;
}
