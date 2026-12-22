import { getMessages, msg } from "gt-react-native";
import { Linking } from "react-native";
import * as Dialog from "../components/ui/Dialog";
import { rootNavigationRef, whenRootNavigationReady } from "../lib/rootNavigation";
import { finishSignIn, isSignInOpen } from "./integrations";

async function receive(url: string | null | undefined) {
  if (!url || isSignInOpen()) return;
  try {
    const finished = await finishSignIn(url);
    if (finished)
      whenRootNavigationReady(() => rootNavigationRef.navigate("TetIntegration", finished));
  } catch {
    const m = await getMessages();
    Dialog.alert(
      m(msg("Could not finish the sign-in")),
      m(msg("Start it again from Integrations.")),
    );
  }
}

/** Takes an integration's sign-in answer that arrives after its window closed or the app restarted. */
export function installSignInReturns() {
  void Linking.getInitialURL().then(receive, () => undefined);
  const subscription = Linking.addEventListener("url", ({ url }) => void receive(url));
  return () => subscription.remove();
}
