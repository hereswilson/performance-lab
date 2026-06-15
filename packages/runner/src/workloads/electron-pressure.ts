import { createElectronPressureWorkload } from "../modules/electron-pressure/PublicAPI/index.ts"
import { createDesktopAppWorkload } from "./desktop-app.ts"

export const electronPressureWorkload = createElectronPressureWorkload({ createDesktopAppWorkload })
