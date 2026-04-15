import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from '../decorators/roles.decorator';
import { UserRole } from '../enums/user-role.enum';

@Injectable()
export class RoleGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<UserRole[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!required || required.length === 0) return true;

    const req = context.switchToHttp().getRequest();

    if (required.includes(UserRole.HCM_API_KEY)) {
      const apiKey = req.headers['x-hcm-api-key'];
      const expected = process.env.HCM_API_KEY || 'test-api-key';
      if (apiKey === expected) return true;
    }

    const role = req.headers['x-user-role'];
    const employeeId = req.headers['x-employee-id'];
    if (!role) throw new UnauthorizedException('Missing X-User-Role header');

    req.userRole = role;
    req.userEmployeeId = employeeId;

    if (required.includes(role as UserRole)) return true;
    throw new ForbiddenException(`Requires one of: ${required.join(', ')}`);
  }
}
