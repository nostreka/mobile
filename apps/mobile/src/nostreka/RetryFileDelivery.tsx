import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, ThreadId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { Pressable } from "react-native";
import { SymbolView } from "../components/ui/AppSymbol";
import { Button } from "../components/ui/Button";
import * as Dialog from "../components/ui/Dialog";
import { attachmentEnvironment } from "../state/attachments";
import { useEnvironmentServerConfig } from "../state/entities";
import { useAtomCommand } from "../state/use-atom-command";
import { retryOperation } from "./fileState";
import { nostrekaTetClient as tet, type TetWorkFile } from "./tetClient";

function RetryButton({
  name,
  retry,
  iconOnly,
}: {
  name: string;
  retry: () => Promise<boolean>;
  iconOnly?: boolean | undefined;
}) {
  const gt = useGT();
  const [busy, setBusy] = useState(false);
  const label = gt`Retry saving ${{ name }}`;
  const press = async () => {
    if (busy) return;
    setBusy(true);
    const accepted = await retry().catch(() => false);
    setBusy(false);
    if (!accepted) Dialog.alert(gt`Could not save file`, name);
  };
  return iconOnly ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy, disabled: busy }}
      disabled={busy}
      onPress={() => void press()}
      hitSlop={6}
      className="h-7 w-7 items-center justify-center disabled:opacity-40"
    >
      <SymbolView name="arrow.clockwise" size={16} tintColorClassName="accent-foreground" />
    </Pressable>
  ) : (
    <Button
      size="compact"
      icon="arrow.clockwise"
      label={label}
      loading={busy}
      onPress={() => void press()}
    />
  );
}

export function RetryThreadFile({
  environmentId,
  threadId,
  operationId,
  name,
  iconOnly,
}: {
  environmentId: EnvironmentId;
  threadId: ThreadId;
  operationId: string;
  name: string;
  iconOnly?: boolean;
}) {
  const config = useEnvironmentServerConfig(environmentId);
  const permitted = useAtomValue(attachmentEnvironment.retryDelivery.permissionAtom(environmentId));
  const retry = useAtomCommand(attachmentEnvironment.retryDelivery, { reportFailure: false });
  if (!permitted || config?.environment.capabilities.fileDeliveryRetryVersion !== 1) return null;
  return (
    <RetryButton
      name={name}
      iconOnly={iconOnly}
      retry={async () =>
        AsyncResult.isSuccess(await retry({ environmentId, input: { threadId, operationId } }))
      }
    />
  );
}

export function RetryTetFile({ file }: { file: TetWorkFile }) {
  const operationId = retryOperation(file);
  const ref = file.ref;
  const spaceId = ref?.spaceId;
  if (!operationId || !ref || !spaceId || file.canRetryDelivery !== true) return null;
  return (
    <RetryButton
      name={file.name}
      retry={async () =>
        (await tet.call<{ ok: boolean }>("retryFileDelivery", spaceId, { ref, operationId })).ok ===
        true
      }
    />
  );
}
