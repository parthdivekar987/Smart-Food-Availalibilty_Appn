import axios from "axios"
import toast from "react-hot-toast"

// Hosted backend (Render). Production builds fall back to it, so a host that forgets the
// VITE_* settings still works instead of calling localhost.
const HOSTED_BACKEND = "https://smartfood-restaurant-api-pd.onrender.com"

// Production: same-site "/api/v1" (Netlify forwards it to the backend). Development: local backend.
export const API_BASE_URL: string =
  import.meta.env.VITE_API_BASE_URL || (import.meta.env.PROD ? "/api/v1" : "http://localhost:4000/api/v1")
/**
 * Backend origin (no /api/v1), used for uploaded files. Empty when the API is served from the
 * same site (e.g. Netlify proxies /api and /uploads to the backend), so URLs stay same-origin.
 */
export const BACKEND_ORIGIN: string = API_BASE_URL.replace(/\/api\/v1\/?$/, "")
/**
 * Where the live-update socket connects. Static hosts like Netlify can't proxy WebSockets, so
 * production builds point this straight at the backend (browsers don't apply CORS to WebSockets).
 */
export const SOCKET_ORIGIN: string =
  (import.meta.env.VITE_SOCKET_URL as string) || (import.meta.env.PROD ? HOSTED_BACKEND : BACKEND_ORIGIN)

const axiosClient = axios.create({
  baseURL: API_BASE_URL,
  // The hosted API sleeps when idle and can take ~30–60 s to wake up
  timeout: 60000,
  headers: {
    "Content-Type": "application/json",
  },
})

// Start waking the API as soon as the app loads, before the first real request needs it
if (typeof window !== "undefined") {
  fetch(`${API_BASE_URL}/health`, { mode: "cors", cache: "no-store" }).catch(() => {})
}

/** Requests that are safe to repeat (never orders, payments or other writes) */
const isSafeToRetry = (config: any) => !config?.method || config.method.toLowerCase() === "get"
const WAKE_TOAST_ID = "api-waking"
const MAX_RETRIES = 3
/** No reply, or the host's proxy gave up waiting for a sleeping backend (502/503/504) */
const isWakingUp = (error: any) => !error.response || [502, 503, 504].includes(error.response.status)
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

const clearAuth = () => {
  localStorage.removeItem("accessToken")
  localStorage.removeItem("refreshToken")
  localStorage.removeItem("user")
}

// Attach the access token to every request
axiosClient.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem("accessToken")
    if (token) {
      config.headers["Authorization"] = `Bearer ${token}`
    }
    return config
  },
  (error) => Promise.reject(error)
)

// Unwrap response data; transparently refresh an expired access token once
axiosClient.interceptors.response.use(
  (response) => {
    toast.dismiss(WAKE_TOAST_ID)
    return response.data
  },
  async (error) => {
    const originalRequest = error.config

    // No response at all (server asleep / waking, flaky mobile data): retry reads a couple of times
    if (isWakingUp(error) && originalRequest && isSafeToRetry(originalRequest) && !axios.isCancel(error)) {
      originalRequest._networkRetries = (originalRequest._networkRetries || 0) + 1
      if (originalRequest._networkRetries <= MAX_RETRIES) {
        toast.loading("Waking up the server… this can take a few seconds", { id: WAKE_TOAST_ID })
        await sleep(2000 * originalRequest._networkRetries)
        return axiosClient(originalRequest)
      }
      toast.dismiss(WAKE_TOAST_ID)
    }

    if (error.response?.status === 401 && originalRequest && !originalRequest._retry) {
      originalRequest._retry = true
      const refreshToken = localStorage.getItem("refreshToken")

      if (refreshToken) {
        try {
          const response = await axios.post(`${API_BASE_URL}/auth/refresh`, { refreshToken })
          const { accessToken } = response.data

          localStorage.setItem("accessToken", accessToken)
          axiosClient.defaults.headers.common["Authorization"] = `Bearer ${accessToken}`
          originalRequest.headers["Authorization"] = `Bearer ${accessToken}`

          return axiosClient(originalRequest)
        } catch (refreshError) {
          console.error("Session expired:", refreshError)
          clearAuth()
          window.location.href = "/login"
        }
      } else {
        clearAuth()
      }
    }

    return Promise.reject(error)
  }
)

/** Extract a human-readable message from an API error */
export const getApiErrorMessage = (error: any, fallback = "Something went wrong. Please try again."): string => {
  if (!error?.response || [502, 503, 504].includes(error.response.status)) {
    return "The server is taking too long to respond. Please try again in a moment."
  }
  return error.response.data?.message || error.response.data?.error || fallback
}

export default axiosClient
