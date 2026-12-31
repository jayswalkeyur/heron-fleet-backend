import type { Server } from 'socket.io';
let instance:Server|undefined;
export const setSocketServer=(io:Server)=>{instance=io;};
export const getSocketServer=()=>instance;
export function emitInspectionUpdate(organisationId:string,inspectionId:string,payload:unknown){instance?.to(`inspection:${organisationId}:${inspectionId}`).emit('inspection:updated',payload);instance?.to(`org:${organisationId}`).emit('inspection:list-updated',{inspectionId});}
