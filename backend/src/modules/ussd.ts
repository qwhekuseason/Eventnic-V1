import { Request, Response } from 'express';
import { getFirestore } from 'firebase-admin/firestore';
import { applyVote, endOfDay } from './events';
import { chargeMobileMoney, ghanaMomoProvider } from './paystack';
import { logger } from '../lib/logger';

const SITE = (process.env.APP_URL || 'https://eventnic-v1-nw.vercel.app').replace(/^https?:\/\//, '');

/** Platform fee on votes, matching what the web checkout adds on top of the vote price. */
const voteFeePercent = async (): Promise<number> => {
  const data = (await getFirestore().collection('platformSettings').doc('finance').get()).data() || {};
  const pct = Number(data.voteFeePercent ?? data.deductionFeePercent);
  return Number.isFinite(pct) ? pct : 10;
};

// USSD Endpoint (Africa's Talking format)
export const handleUSSD = async (req: Request, res: Response): Promise<void> => {
  const { sessionId, serviceCode, phoneNumber, text } = req.body;
  
  // text is a string of inputs separated by '*'
  const inputs = text ? text.split('*') : [];
  let response = '';

  const db = getFirestore();

  try {
    if (inputs.length === 0 || text === '') {
      response = `CON Welcome to Eventnic Awards Voting.
Please enter the 4-character Event Code:`;
    } 
    else if (inputs.length === 1) {
      const eventCode = inputs[0].toUpperCase();
      
      // Fetch events to find matching prefix
      const eventsSnap = await db.collection('events').where('votingEnabled', '==', true).get();
      let matchedEvent: any = null;
      eventsSnap.forEach(doc => {
        if (doc.id.toUpperCase().startsWith(eventCode)) {
          matchedEvent = doc.data();
        }
      });

      if (!matchedEvent) {
        response = `END Event not found. Please check the code and try again.`;
      } else {
        response = `CON Event: ${matchedEvent.title.substring(0, 20)}
Enter the 4-character Nominee Code:`;
      }
    }
    else if (inputs.length === 2) {
      const eventCode = inputs[0].toUpperCase();
      const nomineeCode = inputs[1].toUpperCase();

      const eventsSnap = await db.collection('events').where('votingEnabled', '==', true).get();
      let matchedEvent: any = null;
      let matchedNominee: any = null;
      let matchedCategory: any = null;

      eventsSnap.forEach(doc => {
        if (doc.id.toUpperCase().startsWith(eventCode)) matchedEvent = doc.data();
      });

      if (!matchedEvent) {
        response = `END Event not found.`;
      } else {
        for (const cat of matchedEvent.votingCategories || []) {
          for (const nom of cat.nominees || []) {
            if (nom.id.toUpperCase().startsWith(nomineeCode)) {
              matchedNominee = nom;
              matchedCategory = cat;
              break;
            }
          }
        }

        if (!matchedNominee) {
          response = `END Nominee not found for this event.`;
        } else {
          response = `CON Nominee: ${matchedNominee.name.substring(0, 20)}
Price: GH₵${matchedEvent.votePrice || 0}/vote
How many votes do you want to cast?`;
        }
      }
    }
    else if (inputs.length === 3) {
      const eventCode = inputs[0].toUpperCase();
      const nomineeCode = inputs[1].toUpperCase();
      const voteCount = parseInt(inputs[2], 10);

      if (isNaN(voteCount) || voteCount < 1) {
        response = `END Invalid number of votes.`;
      } else {
        const eventsSnap = await db.collection('events').where('votingEnabled', '==', true).get();
        let matchedEvent: any = null;
        let matchedNominee: any = null;
        let matchedCategory: any = null;

        eventsSnap.forEach(doc => {
          if (doc.id.toUpperCase().startsWith(eventCode)) matchedEvent = doc.data();
        });

        if (matchedEvent) {
          for (const cat of matchedEvent.votingCategories || []) {
            for (const nom of cat.nominees || []) {
              if (nom.id.toUpperCase().startsWith(nomineeCode)) {
                matchedNominee = nom;
                matchedCategory = cat;
                break;
              }
            }
          }
        }

        if (!matchedEvent || !matchedNominee) {
          response = `END Error verifying nominee or event.`;
        } else {
          const votingEnd = endOfDay(matchedEvent.votingEndDate || matchedEvent.date);
          const subtotal = voteCount * (Number(matchedEvent.votePrice) || 0);
          const voteId = `ussd_${String(sessionId).replace(/[^A-Za-z0-9]/g, '')}`;
          const vote = {
            eventId: matchedEvent.id,
            categoryId: matchedCategory.id,
            nomineeId: matchedNominee.id,
            qty: voteCount,
            voterId: phoneNumber,
            subtotal,
            source: 'USSD' as const,
            voteId,
          };

          if (matchedEvent.status !== 'published') {
            response = `END This event is not open for voting.`;
          } else if (votingEnd !== null && Date.now() > votingEnd) {
            response = `END Voting for this event has ended.`;
          } else if (voteCount > 10000) {
            response = `END Too many votes. Please enter a smaller number.`;
          } else if (subtotal <= 0) {
            await applyVote(vote);
            response = `END Success! You cast ${voteCount} vote(s) for ${matchedNominee.name}.`;
          } else {
            const momo = ghanaMomoProvider(String(phoneNumber));
            if (!momo) {
              response = `END Your network is not supported for USSD payment. Vote online at ${SITE}`;
            } else {
              const fee = Math.round(subtotal * ((await voteFeePercent()) / 100) * 100) / 100;
              const total = subtotal + fee;
              const reference = `ussd-${voteId}`;

              // The vote is only counted when Paystack confirms the payment (see webhooks.ts).
              await db.collection('votes').doc(voteId).set({
                id: voteId,
                eventId: vote.eventId,
                categoryId: vote.categoryId,
                nomineeId: vote.nomineeId,
                voterId: phoneNumber,
                quantity: voteCount,
                amount: subtotal,
                paymentReference: reference,
                source: 'USSD',
                status: 'pending_payment',
                createdAt: Date.now(),
              });

              try {
                const status = await chargeMobileMoney({
                  email: `${momo.local}@ussd.eventnic.app`,
                  amount: total,
                  phone: momo.local,
                  provider: momo.provider,
                  reference,
                  metadata: { type: 'ussd_vote', vote_id: voteId, event_id: vote.eventId },
                });
                response = status === 'send_otp'
                  ? `END Your network needs an extra verification step. Please vote online at ${SITE}`
                  : `END Approve the GH₵${total.toFixed(2)} MoMo prompt on your phone to cast ${voteCount} vote(s) for ${matchedNominee.name}.`;
              } catch (chargeErr) {
                logger.error('USSD MoMo charge failed:', chargeErr);
                await db.collection('votes').doc(voteId).update({ status: 'payment_failed' });
                response = `END We couldn't start the payment. Please try again or vote at ${SITE}`;
              }
            }
          }
        }
      }
    }
    else {
      response = `END Invalid input.`;
    }

    res.set('Content-Type', 'text/plain');
    res.send(response);

  } catch (error) {
    logger.error('USSD Error:', error);
    res.set('Content-Type', 'text/plain');
    res.send('END An error occurred. Please try again.');
  }
};
