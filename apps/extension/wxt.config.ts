import { defineConfig } from "wxt";

/**
 * The public key fixes the extension ID, so the site can message it. The Chrome Web Store
 * rejects a manifest with a `key`, so store builds leave it out and the store's key applies.
 * Site builds keep it: the site serves that zip for loading unpacked.
 */
export const EXTENSION_KEY =
  "MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAzZkEA8lFmk0yrkHiMKQzagPvu+DgeXQbz3u8LT9cTNotU3ymKG1ovXIFoVAI6NfkHZHbiEvG1cnbs96LQlhBb+h2LNPmsRdJBqZceZepLwBasgWJFewyiZOLl2sQ5rpLM1QfVoW07dGm2U7bpxQ5RJiak2BKYWkdthfaoxzY3oylwIhLsQhfv43kJ/yAHxRMoj/3pXEUy/0mU1tKcnFkOAGwJuwe902/2aS3XkKEFiyk3E+EHWUT0KmcfGm6qlUlEES03dlMzqHlfKgRbrK2oJgyoZD73Gw8tWkc/zBDvrZYaLWzCaaCkJ0WnOhHzH//poXX+p6AaSBrm9Phg3wV0wIDAQAB";

/** Sites that may hand the extension a token, and that it then calls. */
const SITE = "https://verbatim.rising.sh/*";
const LOCAL_SITE = "http://localhost/*";

export default defineConfig({
  srcDir: "src",
  outDir: ".output",
  manifestVersion: 3,
  zip: { artifactTemplate: "verbatim-capture-{{version}}-{{browser}}{{modeSuffix}}.zip" },

  manifest: ({ mode }) => {
    const store = mode === "store";
    const sites = store || mode === "site" ? [SITE] : [SITE, LOCAL_SITE];
    return {
      name: "Verbatim Capture",
      description: "Captures Google Meet captions and call audio into a Verbatim lesson.",
      key: store ? undefined : EXTENSION_KEY,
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
      host_permissions: sites,
      // Toolbar invocation grants tab capture. Overlay clicks do not.
      action: {
        default_title: "Verbatim - start the lesson with audio (Alt+Shift+V)",
      },
      // The shortcut counts as a toolbar invocation, so it grants tab capture too.
      commands: {
        _execute_action: {
          suggested_key: { default: "Alt+Shift+V" },
          description: "Start the lesson with audio",
        },
      },
      externally_connectable: { matches: sites },
    };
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
