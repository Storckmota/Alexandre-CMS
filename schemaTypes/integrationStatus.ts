import {defineField, defineType} from 'sanity'
export const integrationStatus = defineType({
  name:'integrationStatus',title:'Instagram connection',type:'document',liveEdit:true,
  fields:[
    defineField({name:'status',title:'Connection status',type:'string',readOnly:true}),
    defineField({name:'configured',title:'Configured',type:'boolean',readOnly:true}),
    defineField({name:'tokenValid',title:'Connection accepted',type:'boolean',readOnly:true}),
    defineField({name:'accountFound',title:'Professional account found',type:'boolean',readOnly:true}),
    defineField({name:'checkedAt',title:'Last checked',type:'datetime',readOnly:true}),
    defineField({name:'lastSuccessfulAt',title:'Last successful check',type:'datetime',readOnly:true}),
    defineField({name:'processingServiceActive',title:'Processing service active',type:'boolean',readOnly:true}),
    defineField({name:'articleGenerationConfigured',title:'Article generation configured',type:'boolean',readOnly:true}),
    defineField({name:'autoPublishEnabled',title:'Automatic publication enabled',type:'boolean',readOnly:true}),
    defineField({name:'publishingConfigured',title:'Publishing connection configured',type:'boolean',readOnly:true}),
  ],
})
