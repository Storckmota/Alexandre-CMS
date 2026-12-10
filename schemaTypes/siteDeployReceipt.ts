import {defineField,defineType} from 'sanity'

/** Hidden operational idempotency receipt for one published article revision. */
export const siteDeployReceipt=defineType({
  name:'siteDeployReceipt',title:'Site deploy receipt',type:'document',liveEdit:true,
  fields:[
    defineField({name:'articleId',type:'string',readOnly:true}),
    defineField({name:'articleRevision',type:'string',readOnly:true}),
    defineField({name:'claimedAt',type:'datetime',readOnly:true}),
    defineField({name:'completedAt',type:'datetime',readOnly:true}),
  ],
})
