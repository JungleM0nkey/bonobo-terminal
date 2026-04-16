/**
 * App-side wrapper that injects the fetchDirectories API call
 * into the library's DirectoryPicker component.
 */

import { DirectoryPicker as DirectoryPickerBase } from "@bonobo/ui";
import type { DirectoryPickerProps as BaseProps } from "@bonobo/ui";
import { fetchDirectories } from "../../services/projectApi";

type Props = Omit<BaseProps, "onFetchDirectories">;

export function DirectoryPicker(props: Props) {
  return <DirectoryPickerBase {...props} onFetchDirectories={fetchDirectories} />;
}
