import type { Directory } from "expo-file-system";
import { Platform } from "react-native";
import { beginForegroundHandoff } from "../lib/foreground-handoff";
import { numbered } from "./fileBatch";

const codeOf = (error: unknown) =>
  typeof error === "object" && error !== null && "code" in error ? String(error.code) : "";

/** A folder of this phone or of a cloud app on it, or null when the person closed the picker. */
export async function pickSaveFolder(): Promise<Directory | null> {
  const { Directory } = await import("expo-file-system");
  const endHandoff = beginForegroundHandoff();
  try {
    return await Directory.pickDirectoryAsync();
  } catch (error) {
    if (/CANCELL?ED/i.test(codeOf(error))) return null;
    throw error;
  } finally {
    endHandoff();
  }
}

/** Copies a cached file into a picked folder under its own name, or a numbered one when taken. */
export async function saveIntoFolder(folder: Directory, uri: string) {
  const { File } = await import("expo-file-system");
  const file = new File(uri);
  const { name } = file;
  for (let number = 1; ; number++) {
    const free = number === 1 ? name : numbered(name, number);
    // iOS reports a taken name only in words. Android has a code for it, but cannot ask by path.
    if (Platform.OS === "ios" && new File(folder, free).exists) continue;
    if (number > 1) file.rename(free);
    try {
      return await file.copy(folder);
    } catch (error) {
      if (codeOf(error) !== "ERR_DESTINATION_ALREADY_EXISTS" || number >= 1000) throw error;
    }
  }
}
