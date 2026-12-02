/**
 * Camera Viewer Adapter Contract (MVP safe placeholder).
 * Security rule: NEVER expose IP addresses, RTSP/stream URLs, or camera credentials.
 * Video streaming/recording is intentionally NOT required in the MVP.
 */

export interface CameraCatalogRecord {
  id: string;
  code: string;
  name: string;
  sector_id: string;
  sector_name?: string;
  status: "activa" | "inactiva" | "mantenimiento" | "sin_conexion";
  last_checked_at: string | null;
  adapter_type: string;
  notes: string | null;
}

export interface CameraViewAuthorization {
  available: boolean;
  mode: "disabled_mvp" | "signed_proxy_future";
  message: string;
}

export interface CameraViewerAdapter {
  readonly adapterName: string;
  authorizeView(camera: CameraCatalogRecord, userRole: string): CameraViewAuthorization;
}

export class DisabledMvpCameraAdapter implements CameraViewerAdapter {
  readonly adapterName = "disabled_mvp";

  authorizeView(camera: CameraCatalogRecord, userRole: string): CameraViewAuthorization {
    return {
      available: false,
      mode: "disabled_mvp",
      message: `Visualización en vivo desactivada en el MVP para ${camera.code} (perfil ${userRole}). Adaptador reservado para proxy autenticado sin exponer IP ni credenciales.`,
    };
  }
}

export function getCameraViewerAdapter(): CameraViewerAdapter {
  return new DisabledMvpCameraAdapter();
}
