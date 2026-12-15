import type { Role } from "../generated/prisma/client.js";
import type { ResetUser } from "../middlewares/resetToken.middleware.js";
import type { AuthPrincipal } from "./auth-user.js";

declare global {
  namespace Express {
    interface Request {
      /** Set by the authenticate middleware from the verified JWT. */
      user?: {
        id: string;
        name?: string;
        email: string;
        role: Role;
      };
      /**
       * Set by authenticate (Phase 17): the resolved principal (owner or
       * staff) with its server-verified restaurant context. Authorization
       * and tenant resolution must use this — never client-supplied ids.
       */
      principal?: AuthPrincipal;
      /** Set by resetTokenMiddleware from the verified reset JWT. */
      resetUser?: ResetUser;
    }
  }
}
