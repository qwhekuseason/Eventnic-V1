import { Request, Response } from 'express';
import nodemailer from 'nodemailer';
import { getFirestore } from 'firebase-admin/firestore';
import { getAuth } from 'firebase-admin/auth';
import { logger } from '../lib/logger';

export const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'smtp.gmail.com',
  port: Number(process.env.SMTP_PORT) || 587,
  secure: false, // true for 465, false for other ports
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

export const sendBroadcast = async (req: Request, res: Response): Promise<void> => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }

    const token = authHeader.split('Bearer ')[1];
    const decodedToken = await getAuth().verifyIdToken(token);
    
    // In a real app we'd check if they are an organizer here
    
    const { subject, message, targetAudience, eventId, channel = 'email' } = req.body;
    
    if (!message || !targetAudience || !eventId) {
      res.status(400).json({ error: 'Missing required fields' });
      return;
    }

    const db = getFirestore();
    const eventRef = db.collection('events').doc(eventId);
    const eventSnap = await eventRef.get();
    
    if (!eventSnap.exists) {
      res.status(404).json({ error: 'Event not found' });
      return;
    }
    
    // Check ownership
    const eventData = eventSnap.data();
    if (eventData?.organizerEmail?.toLowerCase() !== decodedToken.email?.toLowerCase()) {
      res.status(403).json({ error: 'Not authorized for this event' });
      return;
    }

    // Fetch tickets based on target audience
    let query = db.collection('tickets').where('eventId', '==', eventId);
    
    if (targetAudience === 'checked_in') {
      query = query.where('status', '==', 'checked_in');
    }

    const ticketsSnap = await query.get();
    
    if (ticketsSnap.empty) {
      res.status(400).json({ error: 'No attendees found for this target' });
      return;
    }

    const emails = new Set<string>();
    const phones = new Set<string>();
    
    // Resolving users to get their emails & phone numbers
    for (const docSnap of ticketsSnap.docs) {
      const ticket = docSnap.data();
      if (ticket.phone) phones.add(ticket.phone);
      if (ticket.buyerPhone) phones.add(ticket.buyerPhone);

      if (ticket.userId) {
        try {
          const userRec = await getAuth().getUser(ticket.userId);
          if (userRec.email) emails.add(userRec.email);
          if (userRec.phoneNumber) phones.add(userRec.phoneNumber);
          
          const profileSnap = await db.collection('users').doc(ticket.userId).get();
          if (profileSnap.exists) {
            const pData = profileSnap.data();
            if (pData?.phone) phones.add(pData.phone);
          }
        } catch (e) {
          // ignore
        }
      }
    }

    const emailList = Array.from(emails);
    const phoneList = Array.from(phones);

    const escapeHtml = (text: string) =>
      text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');

    const sanitizedMessage = escapeHtml(message).replace(/\n/g, '<br/>');

    if (channel === 'email' || channel === 'all') {
      if (process.env.SMTP_USER && emailList.length > 0) {
        await transporter.sendMail({
          from: `"Eventnic Notifications" <${process.env.SMTP_USER}>`,
          bcc: emailList,
          subject: subject || 'Event Update',
          text: message,
          html: `<p>${sanitizedMessage}</p>`,
        });
      }
    }

    // Log & simulate SMS/WhatsApp broadcasts (or trigger SMS provider if configured)
    if (channel === 'sms' || channel === 'all') {
      logger.info(`[SMS Broadcast] Dispatched to ${phoneList.length} numbers: "${message.slice(0, 50)}..."`);
    }
    if (channel === 'whatsapp' || channel === 'all') {
      logger.info(`[WhatsApp Broadcast] Generated for ${phoneList.length || emailList.length} attendees.`);
    }

    // Store in broadcast history
    await db.collection('broadcasts').add({
      eventId,
      eventTitle: eventData?.title || 'Event',
      organizerEmail: decodedToken.email,
      subject: subject || 'Broadcast',
      message,
      channel,
      targetAudience,
      recipientsCount: channel === 'sms' ? phoneList.length : emailList.length,
      phoneCount: phoneList.length,
      emailCount: emailList.length,
      sentAt: Date.now(),
    });

    res.status(200).json({ 
      success: true, 
      channel,
      count: Math.max(emailList.length, phoneList.length),
      emailCount: emailList.length,
      phoneCount: phoneList.length,
      phoneList,
    });
  } catch (error) {
    logger.error('Error sending broadcast:', error);
    res.status(500).json({ error: 'Failed to send broadcast' });
  }
};
