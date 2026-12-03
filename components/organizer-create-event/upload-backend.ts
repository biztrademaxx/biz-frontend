import { getAccessToken, refreshAccessTokenIfExpiringSoon } from "@/lib/api"
import {
  IMAGE_UPLOAD_HINT,
  prepareImageFileForUpload,
  parseUploadErrorMessage,
} from "@/lib/prepare-image-upload"

export type UploadProxyKind = "image" | "brochure" | "layout"

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/jpg",
  "image/png",
  "image/webp",
  "image/gif",
  "image/avif",
  "image/svg+xml",
])
const ALLOWED_IMAGE_EXTENSION = /\.(jpe?g|png|webp|gif|avif|svg)$/i

function assertSupportedImageFile(file: File): void {
  const mimeOk = ALLOWED_IMAGE_MIME_TYPES.has(file.type)
  const extOk = ALLOWED_IMAGE_EXTENSION.test(file.name)
  const looseBinary = (!file.type || file.type === "application/octet-stream") && extOk
  if (!mimeOk && !looseBinary) {
    throw new Error("Unsupported image type. Use JPEG, PNG, WebP, GIF, AVIF, or SVG.")
  }
}

/** Upload via same-origin Next.js proxy → Express (Bearer JWT). Never call the API origin from the browser. */
export async function uploadFileViaProxy(file: File, kind: UploadProxyKind = "image"): Promise<string> {
  return uploadEventFileToBackend(file, kind)
}

export { IMAGE_UPLOAD_HINT }

/** @deprecated Prefer {@link uploadFileViaProxy} — same implementation. */
export async function uploadEventFileToBackend(file: File, kind: UploadProxyKind): Promise<string> {
  const useImageRoute = kind === "image" || (kind === "layout" && file.type.startsWith("image/"))
  if (useImageRoute) {
    assertSupportedImageFile(file)
  }

  let uploadFile = file
  if (useImageRoute) {
    uploadFile = await prepareImageFileForUpload(file)
  }

  const formData = new FormData()
  formData.append("file", uploadFile)
  const path = useImageRoute ? "/api/upload/cloudinary" : "/api/upload/brochure"

  await refreshAccessTokenIfExpiringSoon()
  const token = getAccessToken()
  if (!token) {
    throw new Error("Please log in to upload files")
  }

  let response: Response
  try {
    response = await fetch(path, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: formData,
    })
  } catch (cause) {
    console.error("[uploadFileViaProxy] Upload request failed", { path, cause })
    throw new Error(parseUploadErrorMessage(0, cause instanceof Error ? cause.message : "network error"))
  }

  let raw: string
  try {
    raw = await response.text()
  } catch (cause) {
    console.error("[uploadFileViaProxy] Failed to read upload response", { path, cause })
    throw new Error(parseUploadErrorMessage(0, "network error"))
  }
  let data: { success?: boolean; url?: string; message?: string; error?: string } = {}
  if (raw.trim()) {
    try {
      data = JSON.parse(raw)
    } catch {
      throw new Error(parseUploadErrorMessage(response.status, raw))
    }
  }

  if (!response.ok) {
    throw new Error(parseUploadErrorMessage(response.status, raw || data.message || data.error || ""))
  }

  const url = data.url
  if (!url) {
    throw new Error(parseUploadErrorMessage(response.status, data.message || data.error || ""))
  }
  return url
}
