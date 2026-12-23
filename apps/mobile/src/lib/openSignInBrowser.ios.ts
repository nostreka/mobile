import { requireNativeModule } from "expo";

const controls = requireNativeModule<{
  presentSignInBrowser(url: string): Promise<boolean>;
}>("T3NativeControls");

export function openSignInBrowser(url: string) {
  return controls.presentSignInBrowser(url);
}
