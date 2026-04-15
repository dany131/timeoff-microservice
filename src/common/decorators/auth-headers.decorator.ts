import { ExecutionContext, createParamDecorator } from '@nestjs/common';
import { Request } from 'express';

// Custom param decorators bypass @nestjs/swagger's @Headers auto-inference, so
// X-Employee-Id / X-User-Role are documented once via addGlobalParameters in
// main.ts instead of appearing duplicated per endpoint.

export const CallerId = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string | undefined => {
    const req = ctx.switchToHttp().getRequest<Request>();
    const value = req.headers['x-employee-id'];
    return Array.isArray(value) ? value[0] : value;
  },
);

export const CallerRole = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): string | undefined => {
    const req = ctx.switchToHttp().getRequest<Request>();
    const value = req.headers['x-user-role'];
    return Array.isArray(value) ? value[0] : value;
  },
);
