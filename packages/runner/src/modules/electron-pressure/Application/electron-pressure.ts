import { type Workload } from "../../../core/ports.ts"

export function createElectronPressureWorkload(input: {
  createDesktopAppWorkload: (input: { name: string; label: string }) => Workload
}) {
  return input.createDesktopAppWorkload({
    name: "electron-pressure",
    label: "electron-pressure",
  })
}
