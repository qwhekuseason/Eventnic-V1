/** Wires the sign-in service to real infrastructure from config. */
import { config, isAllowedOrigin } from '../config';
import { getDb } from '../db/client';
import { logger } from '../lib/logger';
import { createAfricasTalkingSms, createGoogleClient, createSmtpMailer, logSms, unavailableSms, type SmsSender } from './delivery';
import { createAuthRouter } from './routes';
import { purgeExpired, type AuthDeps } from './service';

function smsFromConfig(): SmsSender {
  const { provider, africasTalking } = config.auth.sms;
  if (provider === 'africastalking') {
    if (africasTalking) return createAfricasTalkingSms(africasTalking);
    logger.warn('SMS_PROVIDER=africastalking but AT_USERNAME/AT_API_KEY are missing; phone sign-in is off');
    return unavailableSms;
  }
  // Codes written to the log must never reach production.
  return config.env === 'production' ? unavailableSms : logSms;
}

let deps: AuthDeps | null = null;

export function authDeps(): AuthDeps {
  if (deps) return deps;
  deps = {
    db: getDb(),
    secret: config.auth.secret,
    appUrl: config.appUrl,
    mailer: createSmtpMailer(),
    sms: smsFromConfig(),
    google: config.auth.google ? createGoogleClient(config.auth.google) : null,
  };
  return deps;
}

export const authRouter = () =>
  createAuthRouter({ deps: authDeps(), secureCookies: config.auth.secureCookies, isAllowedOrigin });

/** Hourly clean-up of expired sessions and spent codes. */
export function startAuthHousekeeping() {
  const timer = setInterval(() => {
    purgeExpired(authDeps()).catch((err) => logger.warn('Auth housekeeping failed', err as Error));
  }, 3600_000);
  timer.unref();
  return timer;
}
