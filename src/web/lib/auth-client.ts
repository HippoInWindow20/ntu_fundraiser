import { passkeyClient } from "@better-auth/passkey/client";
import { adminClient, emailOTPClient, inferAdditionalFields } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

export const authClient = createAuthClient({
  basePath: "/api/auth",
  plugins: [
    adminClient(),
    emailOTPClient(),
    passkeyClient(),
    inferAdditionalFields({
      user: {
        studentId: { type: "string", required: true },
        fname: { type: "string", required: true },
        lname: { type: "string", required: true },
        telNo: { type: "string", required: true },
        accountBalance: { type: "number", input: false },
        status: { type: "string", input: false },
      },
    }),
  ],
});

export const { useSession, signIn, signOut } = authClient;
