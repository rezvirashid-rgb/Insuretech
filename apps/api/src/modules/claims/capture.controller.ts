import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { z } from 'zod';
import { Auth, AuthContext, CorrelationId, RequireTenant, Roles } from '../../platform/http/auth-context';
import { ZodPipe } from '../../platform/http/zod.pipe';
import { CaptureService } from './capture.service';

const uuid = new ParseUUIDPipe(), coord = z.string().regex(/^[\w-]{43}$/);
const ask = z.object({ policyId: z.string().uuid(), publicKey: z.object({ kty: z.literal('EC'), crv: z.literal('P-256'), x: coord, y: coord }) });
const seal = z.object({
  image: z.string().min(16).max(2_000_004).regex(/^[A-Za-z0-9+/]+={0,2}$/), signature: z.string().min(80).max(100), capturedAt: z.string().datetime().transform((s) => new Date(s)),
  lat: z.number().min(-90).max(90).optional(), lng: z.number().min(-180).max(180).optional(),
}).refine((b) => (b.lat === undefined) === (b.lng === undefined), 'Send both lat and lng, or neither');
const attach = z.object({ captureIds: z.array(z.string().uuid()).min(1).max(12) });

@Controller('v1/me')
export class CaptureController {
  constructor(private readonly svc: CaptureService) {}
  @Post('captures') @HttpCode(201) @Roles('CUSTOMER')
  request(@Auth() a: AuthContext, @Body(new ZodPipe(ask)) b: z.output<typeof ask>) { return this.svc.request(a, b); }
  @Post('captures/:id/seal') @HttpCode(200) @Roles('CUSTOMER')
  seal(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(seal)) b: z.output<typeof seal>) { return this.svc.seal(a, c, id, b); }
  @Post('claims/:id/photos') @HttpCode(200) @Roles('CUSTOMER')
  attach(@Auth() a: AuthContext, @CorrelationId() c: string, @Param('id', uuid) id: string, @Body(new ZodPipe(attach)) b: z.output<typeof attach>) { return this.svc.attachToMine(a, c, id, b.captureIds); }
}

@Controller('v1/tenant/claims')
@RequireTenant()
export class ClaimPhotoController {
  constructor(private readonly svc: CaptureService) {}
  @Get(':id/photos/:photoId') @Roles('CLAIMS_OFFICER', 'CLAIMS_MANAGER', 'EXECUTIVE', 'COMPLIANCE')
  image(@Auth() a: AuthContext, @Param('id', uuid) id: string, @Param('photoId', uuid) p: string) { return this.svc.image(a.tenantId!, id, p); }
}
