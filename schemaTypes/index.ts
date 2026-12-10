import {integrationStatus} from './integrationStatus'
import {article} from './article'
import {articleIngestion} from './articleIngestion'
import {socialPost} from './socialPost'
import {siteDeployReceipt} from './siteDeployReceipt'

export const schemaTypes = [article, socialPost, articleIngestion, integrationStatus, siteDeployReceipt]
