import type { Context, Outcome } from 'just-standards/sdk'
import { has, perApp } from '../../stack.ts'

const OTHER = [
  'nodemailer',
  '@sendgrid/mail',
  'postmark',
  'mailgun.js',
  'mailgun-js',
  '@aws-sdk/client-ses',
  '@aws-sdk/client-sesv2',
  '@mailchimp/mailchimp_transactional',
  'mailersend',
  'brevo',
  '@getbrevo/brevo',
]

/** Transactional mail goes through Resend (templates with React Email); no SMTP client or other provider. */
export default function email(ctx: Context): Promise<Outcome> {
  return perApp(
    ctx,
    app => has(app, ...OTHER).length > 0,
    app => `sends mail with ${has(app, ...OTHER).join(', ')}, not resend`,
    'other mail library',
  )
}
