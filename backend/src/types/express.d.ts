import type { Role } from "../generated/prisma/client.js";
import type { ResetUser } from "../middlewares/resetToken.middleware.js";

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
      /** Set by resetTokenMiddleware from the verified reset JWT. */
      resetUser?: ResetUser;
    }
  }
}
