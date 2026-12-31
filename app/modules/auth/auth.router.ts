import { Router } from 'express'; import { rateLimit } from "express-rate-limit";
import argon2 from 'argon2';
import jwt from 'jsonwebtoken';
import { randomBytes, createHmac } from 'node:crypto';
import { prisma } from '../../config/database.config';
import { env } from '../../config/env.config';
import { AppError } from '../../errors/app-error';
import { asyncHandler, ok, requiredString } from '../../utils/http';
import { authenticate } from '../../middleware/auth.middleware';

export const authRouter = Router();
authRouter.use(rateLimit({windowMs:15*60_000,limit:30,standardHeaders:'draft-8',legacyHeaders:false}));
const hash = (v: string) => createHmac('sha256',env.JWT_REFRESH_SECRET).update(v).digest('hex');
function accessToken(user: any) {
  return jwt.sign({ org: user.organisationId, role: user.role, email: user.email, type: 'access' }, env.JWT_ACCESS_SECRET, { subject: user.id, expiresIn: env.JWT_ACCESS_TTL as any });
}
function durationMs(value:string):number { const m=value.match(/^(\d+)([smhd])$/i);if(!m)return 7*86400000;const n=Number(m[1]);const unit=m[2]!.toLowerCase();return n*(unit==='s'?1000:unit==='m'?60000:unit==='h'?3600000:86400000); }
function refreshToken(_user: any) {
  const token = randomBytes(48).toString('base64url');
  return { token, expiresAt: new Date(Date.now() + durationMs(env.JWT_REFRESH_TTL)) };
}
authRouter.post('/login', asyncHandler(async (req, res) => {
  const email = requiredString(req.body.email, 'email', 191).toLowerCase();
  const password = requiredString(req.body.password, 'password', 500);
  const organisationSlug = requiredString(req.body.organisationSlug, 'organisationSlug', 100);
  const org = await prisma.organisation.findUnique({ where: { slug: organisationSlug } });
  const user = org ? await prisma.user.findUnique({ where: { organisationId_email: { organisationId: org.id, email } } }) : null;
  if (!user || !user.isActive || !(await argon2.verify(user.passwordHash, password))) throw new AppError('Invalid email, password or organisation', 401, 'INVALID_CREDENTIALS');
  const refresh = refreshToken(user);
  await prisma.$transaction([
    prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } }),
    prisma.refreshToken.create({ data: { userId: user.id, tokenHash: hash(refresh.token), expiresAt: refresh.expiresAt } })
  ]);
  ok(res, { accessToken: accessToken(user), refreshToken: refresh.token, tokenType: 'Bearer', expiresIn: env.JWT_ACCESS_TTL, user: { id: user.id, email: user.email, firstName: user.firstName, lastName: user.lastName, role: user.role, organisationId: user.organisationId, timezone: user.timezone } });
}));
authRouter.post('/refresh', asyncHandler(async (req, res) => {
  const token = requiredString(req.body.refreshToken, 'refreshToken', 500);
  const record = await prisma.refreshToken.findUnique({ where: { tokenHash: hash(token) }, include: { user: true } });
  if (!record || record.revokedAt || record.expiresAt < new Date() || !record.user.isActive) throw new AppError('Refresh token is invalid or expired', 401, 'INVALID_REFRESH_TOKEN');
  const next = refreshToken(record.user);
  await prisma.$transaction([
    prisma.refreshToken.update({ where: { id: record.id }, data: { revokedAt: new Date() } }),
    prisma.refreshToken.create({ data: { userId: record.userId, tokenHash: hash(next.token), expiresAt: next.expiresAt } })
  ]);
  ok(res, { accessToken: accessToken(record.user), refreshToken: next.token, tokenType: 'Bearer', expiresIn: env.JWT_ACCESS_TTL });
}));
authRouter.post('/logout', authenticate, asyncHandler(async (req, res) => {
  const token = requiredString(req.body.refreshToken, 'refreshToken', 500);
  await prisma.refreshToken.updateMany({ where: { userId: req.auth!.userId, tokenHash: hash(token), revokedAt: null }, data: { revokedAt: new Date() } });
  ok(res, { loggedOut: true });
}));
authRouter.get('/me', authenticate, asyncHandler(async (req, res) => {
  const user = await prisma.user.findFirst({ where: { id: req.auth!.userId, organisationId: req.auth!.organisationId }, select: { id: true, email: true, firstName: true, lastName: true, role: true, timezone: true, depotId: true, organisationId: true, isActive: true } });
  if (!user) throw new AppError('User not found', 404, 'USER_NOT_FOUND');
  ok(res, user);
}));

authRouter.post('/change-password',authenticate,asyncHandler(async(req,res)=>{const current=requiredString(req.body.currentPassword,'currentPassword',500);const next=requiredString(req.body.newPassword,'newPassword',500);if(next.length<10)throw new AppError('New password must contain at least 10 characters',400,'WEAK_PASSWORD');const user=await prisma.user.findFirst({where:{id:req.auth!.userId,organisationId:req.auth!.organisationId}});if(!user||!(await argon2.verify(user.passwordHash,current)))throw new AppError('Current password is incorrect',400,'INVALID_PASSWORD');await prisma.$transaction([prisma.user.update({where:{id:user.id},data:{passwordHash:await argon2.hash(next)}}),prisma.refreshToken.updateMany({where:{userId:user.id,revokedAt:null},data:{revokedAt:new Date()}})]);ok(res,{passwordChanged:true,refreshTokensRevoked:true});}));
