import { getMessages, msg } from "gt-react-native";

import * as Dialog from "../components/ui/Dialog";
import type { PageProblem } from "./remotePages.mjs";

/** Says why a page did not go back, also when its screen is closed by now. */
export async function reportPageProblem(problem: PageProblem, onClose: () => void) {
  const m = await getMessages();
  const say = (title: string, message: string) =>
    Dialog.alert(title, message, [{ text: m(msg("OK")), onPress: onClose }], {
      onDismiss: onClose,
    });
  if (problem === "unknown")
    return say(
      m(msg("Could not confirm that the page went back")),
      m(msg("Open the page and check who has control.")),
    );
  say(
    m(msg("The page was not handed back")),
    problem === "unsent"
      ? m(
          msg(
            "Your last input did not arrive. Check the page. If you hand it back again, it goes back as it is.",
          ),
        )
      : problem === "kept"
        ? m(msg("You still have it. Try again."))
        : m(msg("Its control changed in the meantime. Check the page and try again.")),
  );
}
