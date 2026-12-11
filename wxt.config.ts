import { defineConfig } from "wxt";

/** The public key keeps the unpacked extension ID stable, so the site can message it. */
const EXTENSION_KEY =
  "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAzZkEA8lFmk0yrkHiMKQzagPvu+DgeXQbz3u8LT9cTNotU3ymKG1ovXIFoVAI6NfkHZHbiEvG1cnbs96LQlhBb+h2LNPmsRdJBqZceZepLwBasgWJFewyiZOLl2sQ5rpLM1QfVoW07dGm2U7bpxQ5RJiak2BKYWkdthfaoxzY3oylwIhLsQhfv43kJ/yAHxRMoj/3pXEUy/0mU1tKcnFkOAGwJuwe902/2aS3XkKEFiyk3E+EHWUT0KmcfGm6qlUlEES03dlMzqHlfKgRbrK2oJgyoZD73Gw8tWkc/zBDvrZYaLWzCaaCkJ0WnOhHzH//poXX+p6AaSBrm9Phg3wV0wIDAQAB";

/** Sites that may hand the extension a token, and that it then calls. */
const SITES = ["https://verbatim.rising.sh/*", "http://localhost/*"];

export default defineConfig({
  srcDir: "src/extension",
  outDir: ".output",
  manifestVersion: 3,

  manifest: {
    name: "Verbatim Capture",
    description: "Captures Google Meet captions and call audio into a Verbatim lesson.",
    key: EXTENSION_KEY,
    permissions: [
      // Stores auth and in-flight capture state.
      "storage",
      // Sends state and opens the connect page.
      "tabs",
      // Revives the service worker so buffered lines keep flushing.
      "alarms",
      // MediaRecorder and blobs need a document.
      "offscreen",
      // Captures audio from a tab after the user invokes the extension.
      "tabCapture",
    ],
    host_permissions: SITES,
    // Toolbar invocation grants tab capture. Overlay clicks do not.
    action: {
      default_title: "Verbatim - allow audio recording for this call",
    },
    externally_connectable: { matches: SITES },
  },

  vite: () => ({
    define: {
      "import.meta.env.WXT_WEB_ORIGIN": JSON.stringify(
        process.env.WXT_WEB_ORIGIN || "https://verbatim.rising.sh",
      ),
    },
    build: {
      // Separate maps keep the service worker debuggable.
      sourcemap: true,
    },
  }),
});
