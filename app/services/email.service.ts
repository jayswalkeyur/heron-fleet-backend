import nodemailer from 'nodemailer';
import { env } from '../config/env.config';
const transport=nodemailer.createTransport({host:env.SMTP_HOST,port:env.SMTP_PORT,secure:false});
export async function sendEmail(to:string,subject:string,text:string){await transport.sendMail({from:env.SMTP_FROM,to,subject,text});}
