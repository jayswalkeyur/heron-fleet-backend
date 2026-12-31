import { Worker } from 'bullmq'; import pdf from 'pdf-parse'; import { GetObjectCommand } from '@aws-sdk/client-s3'; import { prisma } from '../config/database.config'; import { redis } from '../config/redis.config'; import { s3 } from '../config/storage.config'; import { env } from '../config/env.config'; import { logger } from '../logger/logger';
function extract(text:string){
 const pick=(patterns:RegExp[])=>{for(const p of patterns){const m=text.match(p);if(m?.[1])return m[1].trim();}return null;};
 const registration=pick([/(?:vehicle\s+registration|registration|reg\.)\s*[:#-]?\s*([A-Z0-9 ]{5,12})/i]);
 const date=pick([/(?:inspection\s+date|date\s+of\s+inspection|date)\s*[:#-]?\s*(\d{4}-\d{2}-\d{2}|\d{1,2}\s+[A-Za-z]+\s+\d{4})/i]);
 const inspector=pick([/(?:inspector|inspected\s+by)\s*[:#-]?\s*([A-Za-z][A-Za-z .'-]{1,80})/i]);
 const odo=pick([/(?:odometer(?:\s+reading)?|mileage)\s*[:#-]?\s*([\d,]+(?:\.\d+)?)\s*(km|miles|mile|mi)?/i]);
 const defect=pick([/(?:defects\s+found|number\s+of\s+defects|defect\s+count)\s*[:#-]?\s*(\d+)/i]);
 const itemRows=text.split(/\r?\n/).map(line=>line.trim()).filter(Boolean).flatMap(line=>{const m=line.match(/^([A-Za-z][A-Za-z /-]{1,50})\s+(Pass|Satisfactory|Defect|Advisory)(?:\s+(Minor|Major|Dangerous|Critical))?\s*(.*)$/i)||line.match(/^([A-Za-z][A-Za-z /-]{1,50})\s*:\s*(Pass|Satisfactory|Defect|Advisory)(?:\s*[-:]?\s*(Minor|Major|Dangerous|Critical))?\s*(.*)$/i);if(!m)return[];const raw=(m[3]|| (m[2]!.toLowerCase()==='advisory'?'Minor':null)||'').toUpperCase();const severity=raw==='DANGEROUS'||raw==='CRITICAL'?'CRITICAL':raw==='MAJOR'?'MAJOR':raw==='MINOR'?'MINOR':m[2]!.toLowerCase()==='pass'||m[2]!.toLowerCase()==='satisfactory'?'NONE':null;return[{itemName:m[1]!.trim(),result:m[2]!,severity,description:m[4]?.trim()||null,confidence:0.85}];});
 const severityText=(text.match(/\b(dangerous|critical|major|advisory|minor)\b/ig)||[]).map(x=>x.toLowerCase());
 const severityRanks:Record<string,number>={NONE:0,MINOR:1,MAJOR:2,CRITICAL:3};
 const severity=itemRows.reduce((max:any,item:any)=>(severityRanks[item.severity]??0)>(severityRanks[max]??0)?item.severity:max, severityText.includes('dangerous')||severityText.includes('critical')?'CRITICAL':severityText.includes('major')?'MAJOR':severityText.includes('advisory')||severityText.includes('minor')?'MINOR':defect!==null&&Number(defect)===0?'NONE':null);
 const dateValue=date?new Date(date):null;
 const odoNumber=odo?.match(/[\d,.]+/)?.[0];const odometerValue=odoNumber?Number(odoNumber.replaceAll(',','')):null;
 const unit=odo?.match(/\b(km|miles|mile|mi)\b/i)?.[0].toLowerCase();
 const fields={vehicleRegistration:{value:registration,confidence:registration?0.9:0},inspectionDate:{value:dateValue&&!Number.isNaN(dateValue.getTime())?dateValue.toISOString().slice(0,10):null,confidence:dateValue&&!Number.isNaN(dateValue.getTime())?0.9:0},inspectorName:{value:inspector,confidence:inspector?0.85:0},odometer:{value:odometerValue,unit:(unit?.startsWith('mi')?'MILES':'KM') as 'MILES'|'KM',confidence:odometerValue!==null?0.9:0},defectCount:{value:defect!==null?Number(defect):itemRows.length?itemRows.filter((x:any)=>x.result.toLowerCase()==='defect'||x.result.toLowerCase()==='advisory').length:null,confidence:defect!==null?0.9:itemRows.length?0.7:0},highestSeverity:{value:severity,confidence:severity?0.75:0}};
 return {fields,items:itemRows};
}

export const pdfWorker = redis
  ? new Worker(
      'pdf-processing',
      async (job) => {
        const report = await prisma.inspectionReport.findUnique({
          where: { id: job.data.reportId },
          include: { inspection: { include: { vehicle: true } } },
        });

        if (!report) return;

        await prisma.inspectionReport.update({
          where: { id: report.id },
          data: { processingStatus: 'PROCESSING' },
        });

        try {
          const obj = await s3.send(
            new GetObjectCommand({
              Bucket: env.S3_BUCKET,
              Key: report.objectKey,
            })
          );

          const chunks: Buffer[] = [];

          for await (const c of obj.Body as any) {
            chunks.push(Buffer.from(c));
          }

          const parsed = await pdf(Buffer.concat(chunks));

          if (!parsed.text || !parsed.text.trim()) {
            throw new Error(
              'No selectable text found. Scanned PDFs and OCR are not supported.'
            );
          }

          const extracted = extract(parsed.text);
          const registration = extracted.fields.vehicleRegistration.value;

          if (
            registration &&
            registration.replaceAll(' ', '').toUpperCase() !==
              report.inspection.vehicle.registration
                .replaceAll(' ', '')
                .toUpperCase()
          ) {
            throw new Error(
              `PDF registration ${registration} does not match vehicle ${report.inspection.vehicle.registration}`
            );
          }

          await prisma.$transaction(async (tx:any) => {
            await tx.inspectionReport.update({
              where: { id: report.id },
              data: {
                processingStatus: 'COMPLETED',
                processedAt: new Date(),
                extractedText: parsed.text.slice(0, 500000),
              },
            });

            await tx.inspection.update({
              where: { id: report.inspectionId },
              data: {
                inspectionDate: extracted.fields.inspectionDate.value
                  ? new Date(extracted.fields.inspectionDate.value)
                  : undefined,
                inspectorName:
                  extracted.fields.inspectorName.value || undefined,
                odometerValue:
                  extracted.fields.odometer.value ?? undefined,
                odometerUnit: extracted.fields.odometer.unit,
                defectCount:
                  extracted.fields.defectCount.value ??
                  extracted.items.filter((x: any) => x.severity !== 'NONE')
                    .length,
                highestSeverity:
                  extracted.fields.highestSeverity.value as any,
                extractedConfidence: extracted.fields as any,
                version: { increment: 1 },
              },
            });

            if (extracted.items.length) {
              await tx.inspectionItem.deleteMany({
                where: { inspectionId: report.inspectionId },
              });

              await tx.inspectionItem.createMany({
                data: extracted.items.map((item: any, index: number) => ({
                  inspectionId: report.inspectionId,
                  itemName: item.itemName,
                  result: item.result,
                  severity: item.severity,
                  description: item.description,
                  confidence: item.confidence,
                  sortOrder: index,
                })),
              });

              await tx.defect.deleteMany({
                where: { inspectionId: report.inspectionId },
              });

              const defects = extracted.items.filter(
                (x: any) => x.severity && x.severity !== 'NONE'
              );

              if (defects.length) {
                await tx.defect.createMany({
                  data: defects.map((item: any) => ({
                    inspectionId: report.inspectionId,
                    itemName: item.itemName,
                    severity: item.severity,
                    description: item.description || item.result,
                  })),
                });
              }
            }
          });
        } catch (error) {
          const message =
            error instanceof Error ? error.message : 'PDF processing failed';

          await prisma.inspectionReport.update({
            where: { id: report.id },
            data: {
              processingStatus: 'FAILED',
              processingError: message,
              processedAt: new Date(),
            },
          });

          throw error;
        }
      },
      {
        connection: redis,
        concurrency: 3,
      }
    )
  : null;

pdfWorker?.on('failed', (job, error) => {
  logger.error(
    { jobId: job?.id, err: error },
    'PDF job failed'
  );
});
