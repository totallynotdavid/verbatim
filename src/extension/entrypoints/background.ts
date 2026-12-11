import { defineBackground } from "wxt/utils/define-background";
import { registerBackground } from "../background/service";

export default defineBackground({
  type: "module",
  main() {
    registerBackground();
  },
});
