import { File, Paths } from "expo-file-system"
import * as Updates from "expo-updates"
import ApkUpdater, { InstallStatus } from "../modules/apk-updater"

// Lo publica el workflow CI junto a la APK, en el release de la última versión (vX.Y.Z).
const INFO_URL = "https://github.com/kevvj/filtro-llamadas/releases/latest/download/version.json"

export type ApkRelease = { versionCode: number; version: string; url: string; notes?: string }

export const updaterAvailable = () => !!ApkUpdater
export const installedVersion = () => ApkUpdater?.versionName() ?? ""
// Actualización OTA en uso (primeros caracteres del id); vacío si corre el JS que trae la APK
export const otaId = () => (Updates.isEnabled && !Updates.isEmbeddedLaunch && Updates.updateId ? Updates.updateId.slice(0, 8) : "")

// La versión nueva si hay una más reciente que la instalada; null si no (o sin internet, o en web).
export async function checkUpdate(): Promise<ApkRelease | null> {
  if (!ApkUpdater) return null
  try {
    const res = await fetch(`${INFO_URL}?t=${Date.now()}`)
    if (!res.ok) return null
    const rel: ApkRelease = await res.json()
    return rel.versionCode > ApkUpdater.versionCode() ? rel : null
  } catch {
    return null
  }
}

export const canInstall = () => ApkUpdater?.canInstall() ?? false
export const openInstallSettings = () => ApkUpdater?.openInstallSettings()
// El permiso de instalar se pide al abrir (así la primera actualización no se detiene), salvo que diga "Ahora no"
const noInstall = () => new File(Paths.document, "sin-instalar")
export const needsInstall = () => !!ApkUpdater && !ApkUpdater.canInstall() && !noInstall().exists
export const skipInstall = () => noInstall().writeSync("1")

// "Mostrar sobre otras apps": con eso Android deja que la app se reabra sola al terminar de actualizarse
export const needsReopen = () => ApkUpdater?.needsReopen?.() ?? false
export const openReopenSettings = () => ApkUpdater?.openReopenSettings()
export const skipReopen = () => ApkUpdater?.skipReopen()

// La APK se baja por detrás mientras se usa la app y se instala la próxima vez que se abre.
const apkFile = (rel: ApkRelease) => new File(Paths.cache, `update-${rel.versionCode}.apk`)
export const apkReady = (rel: ApkRelease) => apkFile(rel).exists

export async function downloadUpdate(rel: ApkRelease, onProgress: (p: number) => void) {
  if (apkReady(rel)) return
  const part = new File(Paths.cache, `update-${rel.versionCode}.part`)
  if (part.exists) part.delete()
  const task = File.createDownloadTask(rel.url, part, {
    onProgress: ({ bytesWritten, totalBytes }) => totalBytes > 0 && onProgress(bytesWritten / totalBytes),
  })
  const done = await task.downloadAsync()
  if (!done) throw new Error("Descarga interrumpida")
  part.moveSync(apkFile(rel)) // solo queda con el nombre final si bajó completa
}

// Se la pasa al instalador de Android. Al terminar, Android cierra la app, la reemplaza y UpdatedReceiver la vuelve a abrir.
export async function installUpdate(rel: ApkRelease) {
  if (!ApkUpdater) throw new Error("Sin actualizador")
  await ApkUpdater.install(apkFile(rel).uri)
}

export const onInstallStatus = (fn: (e: InstallStatus) => void) => ApkUpdater?.addListener("onInstallStatus", fn)
