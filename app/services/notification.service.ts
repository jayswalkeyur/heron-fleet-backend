import { prisma } from '../config/database.config';
import { sendEmail } from './email.service';
export async function notifyUsers(organisationId:string,userIds:string[],type:any,title:string,message:string,data?:unknown){
 const users=await prisma.user.findMany({where:{organisationId,id:{in:userIds},isActive:true},select:{id:true,email:true}});
 for(const user of users){await prisma.notification.create({data:{organisationId,userId:user.id,type,title,message,data:data as any}});await sendEmail(user.email,title,message).catch(()=>undefined);}
}
export async function notifyRoles(organisationId:string,roles:any[],type:any,title:string,message:string,data?:unknown){
 const users=await prisma.user.findMany({where:{organisationId,role:{in:roles},isActive:true},select:{id:true}});
 await notifyUsers(organisationId,users.map(u=>u.id),type,title,message,data);
}
