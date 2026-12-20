import { useCallback, useEffect, useRef, useState } from "react"
import { AppState, Text, View } from "react-native"
import { ApkRelease, apkReady, canInstall, checkUpdate, downloadUpdate, installUpdate, needsInstall, needsReopen, onInstallStatus, openInstallSettings, openReopenSettings, skipInstall, skipReopen, updaterAvailable } from "./update"
import { c, f } from "./theme"
import { Button } from "./ui"

type State =
  | { kind: "idle" }
  | { kind: "permission"; rel: ApkRelease }
  | { kind: "downloading"; rel: ApkRelease; progress: number }
  | { kind: "ready"; rel: ApkRelease }
  | { kind: "installing"; rel: ApkRelease }
  | { kind: "confirm"; rel: ApkRelease }
  | { kind: "error"; rel: ApkRelease; message: string }

const missingPermission = () => (needsInstall() ? "install" : needsReopen() ? "reopen" : null)

const CHECK_EVERY_MS = 30 * 60 * 1000
const AWAY_MS = 2 * 60 * 1000

// Busca versiones nuevas al abrir la app y al volver a ella (máximo cada 30 min) y la baja por detrás.
// Ya bajada, se instala al abrir la app o al volver tras 2 min fuera; Android la reemplaza y la vuelve a abrir.
export default function UpdateBanner() {
  const [state, setState] = useState<State>({ kind: "idle" })
  const [missing, setMissing] = useState(missingPermission)
  const busy = useRef(false)
  const lastCheck = useRef(0)
  const waitingPermission = useRef(false)

  const run = useCallback(async (force = false, apply = false) => {
    if (busy.current || !updaterAvailable()) return
    if (!force && Date.now() - lastCheck.current < CHECK_EVERY_MS) return
    busy.current = true
    lastCheck.current = Date.now()
    try {
      const rel = await checkUpdate()
      if (!rel) return
      if (!apkReady(rel)) {
        // mientras se usa la app: se baja por detrás y queda lista para la próxima vez
        setState({ kind: "downloading", rel, progress: 0 })
        await downloadUpdate(rel, (p) => setState({ kind: "downloading", rel, progress: p }))
        setState({ kind: "ready", rel })
        setTimeout(() => setState((s) => (s.kind === "ready" ? { kind: "idle" } : s)), 6000)
        return
      }
      if (!apply) return
      // la primera vez Android pide permitir que esta app instale actualizaciones
      waitingPermission.current = !canInstall()
      if (waitingPermission.current) {
        setState({ kind: "permission", rel })
        return
      }
      setState({ kind: "installing", rel })
      await installUpdate(rel)
    } catch (e) {
      setState((s) => ("rel" in s ? { kind: "error", rel: s.rel, message: String((e as Error)?.message ?? e) } : s))
    } finally {
      busy.current = false
    }
  }, [])

  useEffect(() => {
    run(true, true)
    let away = 0
    const app = AppState.addEventListener("change", (st) => {
      if (st === "background") away = Date.now()
      if (st !== "active") return
      setMissing(missingPermission())
      // al volver de dar el permiso, o tras 2 min fuera: instala la que ya está bajada
      const apply = waitingPermission.current || (away > 0 && Date.now() - away >= AWAY_MS)
      run(apply, apply)
    })
    const sub = onInstallStatus((e) =>
      setState((s) => {
        if (!("rel" in s)) return s
        if (e.status === "pending") return { kind: "confirm", rel: s.rel }
        if (e.status === "failure") return { kind: "error", rel: s.rel, message: e.message ?? "La instalación falló" }
        return s
      })
    )
    return () => {
      app.remove()
      sub?.remove()
    }
  }, [run])

  if (state.kind === "idle") {
    if (!missing) return null
    const install = missing === "install"
    return (
      <View style={{ backgroundColor: c.card, borderRadius: 16, padding: 20, marginBottom: 12, gap: 12 }}>
        <Text style={{ color: c.text, fontSize: 15, fontFamily: f.medium }}>{install ? "Actualizarse sola" : "Abrirse sola al actualizarse"}</Text>
        <Text style={{ color: c.sub, fontSize: 13, lineHeight: 19, fontFamily: f.regular }}>
          {install
            ? "Permite que la app instale sus actualizaciones. Solo hay que hacerlo una vez."
            : "Activa «Mostrar sobre otras apps». Si sale una lista, toca «Filtro de llamadas». Solo hay que hacerlo una vez."}
        </Text>
        <Button label="Dar permiso" onPress={install ? openInstallSettings : openReopenSettings} />
        <Button
          kind="glass"
          label="Ahora no"
          onPress={() => {
            if (install) skipInstall()
            else skipReopen()
            setMissing(missingPermission())
          }}
        />
      </View>
    )
  }
  const v = state.rel.version

  return (
    <View style={{ backgroundColor: c.card, borderRadius: 16, padding: 20, marginBottom: 12, gap: 12 }}>
      <Text style={{ color: c.text, fontSize: 15, fontFamily: f.medium }}>Versión {v} disponible</Text>

      {state.kind === "permission" && (
        <>
          <Text style={{ color: c.sub, fontSize: 13, lineHeight: 19, fontFamily: f.regular }}>
            Permite que la app se actualice sola. Solo hay que hacerlo una vez.
          </Text>
          <Button label="Permitir actualizaciones" onPress={openInstallSettings} />
        </>
      )}

      {state.kind === "downloading" && (
        <>
          <Text style={{ color: c.sub, fontSize: 13, fontFamily: f.regular }}>Actualizando… {Math.round(state.progress * 100)}%. Puedes seguir usando la app.</Text>
          <View style={{ height: 4, borderRadius: 2, backgroundColor: c.bg, overflow: "hidden" }}>
            <View style={{ height: 4, width: `${Math.round(state.progress * 100)}%`, backgroundColor: c.accent }} />
          </View>
        </>
      )}

      {state.kind === "ready" && (
        <Text style={{ color: c.sub, fontSize: 13, fontFamily: f.regular }}>Lista. Se instala la próxima vez que abras la app.</Text>
      )}

      {state.kind === "installing" && (
        <Text style={{ color: c.sub, fontSize: 13, fontFamily: f.regular }}>Instalando. La app se cerrará y volverá a abrirse sola.</Text>
      )}

      {state.kind === "confirm" && (
        <Text style={{ color: c.sub, fontSize: 13, lineHeight: 19, fontFamily: f.regular }}>
          Android pide confirmar esta primera actualización. Las siguientes serán automáticas.
        </Text>
      )}

      {state.kind === "error" && (
        <>
          <Text style={{ color: c.danger, fontSize: 13, fontFamily: f.regular }}>No se pudo actualizar: {state.message}</Text>
          <Button kind="glass" label="Reintentar" onPress={() => run(true, true)} />
        </>
      )}
    </View>
  )
}
