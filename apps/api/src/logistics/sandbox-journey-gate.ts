import { ServiceUnavailableException } from '@nestjs/common';
/** Only an explicitly enabled local test journey with injected synthetic roads.
 * The ordinary GraphHopper adapter cannot run with ROUTES_PROVIDER=disabled. */
export function sandboxJourneyReady(){
 try{return process.env.CUSTOMER_SANDBOX_JOURNEY_ENABLED==='true'&&process.env.NODE_ENV==='test'&&new URL(process.env.DATABASE_URL??'').pathname.endsWith('_test')&&process.env.ROUTES_PROVIDER==='disabled';}catch{return false;}
}
export function assertSandboxJourney(){if(!sandboxJourneyReady())throw new ServiceUnavailableException('Synthetic customer journey disabled; live checkout remains unavailable');}
