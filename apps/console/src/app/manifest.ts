import type { MetadataRoute } from "next";
import { TAGLINE } from "@/components/brand";

/** Lets people add the console to a phone's home screen or install it on a computer, where it opens like an app. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Citizen Dev",
    short_name: "Citizen Dev",
    description: TAGLINE,
    start_url: "/",
    display: "standalone",
    background_color: "#f5f7fb",
    theme_color: "#1d4fd7",
    icons: [
      { src: "/app-icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/app-icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/app-icon-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
