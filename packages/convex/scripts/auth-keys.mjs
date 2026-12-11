// Prints a fresh JWT_PRIVATE_KEY and JWKS for Convex Auth as an env file for
// `convex env set --from-file`. Convex Auth reads the PEM with its newlines
// replaced by spaces.
import { generateKeyPairSync } from "node:crypto";

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
	modulusLength: 2048,
});
const pem = privateKey
	.export({ type: "pkcs8", format: "pem" })
	.trimEnd()
	.replace(/\n/g, " ");
const jwks = JSON.stringify({
	keys: [{ use: "sig", ...publicKey.export({ format: "jwk" }) }],
});

console.log(`JWT_PRIVATE_KEY='${pem}'`);
console.log(`JWKS='${jwks}'`);
