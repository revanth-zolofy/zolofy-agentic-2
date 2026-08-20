import type { MandateBody } from '../mandate/types.ts';

export interface MandateAuthorizationSigner {
  signCoreMandate(body: MandateBody, bodyDigest: string): Promise<string>;
}

export interface MandateAuthorizationVerifier {
  signCoreMandate(body: MandateBody, bodyDigest: string): Promise<string>;
  verifyCoreMandate(body: MandateBody, bodyDigest: string, authorization: string): Promise<boolean>;
}
