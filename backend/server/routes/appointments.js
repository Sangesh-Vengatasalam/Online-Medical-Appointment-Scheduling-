import { Router } from 'express';
import Appointment from '../models/Appointment.js';
import Doctor from '../models/Doctor.js';

const router = Router();

// Get time slots for a doctor on a specific date
router.get('/slots', async (req, res) => {
	try {
		const { doctorId, date, duration } = req.query;
		if (!doctorId || !date) {
			return res.status(400).json({ error: 'doctorId and date are required' });
		}

		const slotMinutes = parseInt(duration || '30', 10);
		const doctor = await Doctor.findById(doctorId).lean();
		if (!doctor) {
			return res.status(404).json({ error: 'Doctor not found' });
		}
		if (!doctor.available) {
			return res.status(400).json({ error: 'Doctor is not available' });
		}

		// Robust date parsing: accept YYYY-MM-DD or DD-MM-YYYY (local time)
		let year, month, day;
		const parts = date.split('-');
		if (parts.length === 3) {
			// Heuristic: if first part has length 4, it's YYYY-MM-DD; else DD-MM-YYYY
			if (parts[0].length === 4) {
				year = parseInt(parts[0], 10);
				month = parseInt(parts[1], 10) - 1;
				day = parseInt(parts[2], 10);
			} else {
				day = parseInt(parts[0], 10);
				month = parseInt(parts[1], 10) - 1;
				year = parseInt(parts[2], 10);
			}
		}
		const queryDate = new Date(year, month, day, 0, 0, 0, 0);
		if (isNaN(queryDate.getTime())) {
			return res.status(400).json({ error: 'Invalid date' });
		}
		const dayOfWeek = queryDate.getDay();
		let daySlots = (doctor.availableSlots || []).filter(s => s.isActive && s.dayOfWeek === dayOfWeek);
		// Provide default windows if doctor has no configured slots for the day
		if (daySlots.length === 0) {
			daySlots = [
				{ dayOfWeek, startTime: '09:00', endTime: '12:00', isActive: true },
				{ dayOfWeek, startTime: '17:00', endTime: '19:00', isActive: true }
			];
		}
		if (daySlots.length === 0) {
			return res.json({ slots: [] });
		}

		const startOfDay = new Date(queryDate);
		const endOfDay = new Date(queryDate);
		endOfDay.setDate(endOfDay.getDate() + 1);

		const dayAppointments = await Appointment.find({
			doctor: doctorId,
			status: { $in: ['scheduled', 'confirmed'] },
			dateTime: { $gte: startOfDay, $lt: endOfDay }
		}).select('dateTime duration').lean();

		const bookedIntervals = dayAppointments.map(a => ({
			start: new Date(a.dateTime).getTime(),
			end: new Date(a.dateTime).getTime() + (a.duration || 30) * 60000
		}));

		function isOverlapping(startMs, endMs) {
			return bookedIntervals.some(b => b.start < endMs && b.end > startMs);
		}

		function toMinutes(hhmm) {
			const [hh, mm] = hhmm.split(':').map(n => parseInt(n, 10));
			return hh * 60 + mm;
		}

		const slots = [];
		const now = new Date();
		const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
		const isTodayLocal = queryDate.getTime() === todayStart.getTime();
		for (const s of daySlots) {
			const windowStartMin = toMinutes(s.startTime);
			const windowEndMin = toMinutes(s.endTime);
			for (let m = windowStartMin; m + slotMinutes <= windowEndMin; m += slotMinutes) {
				const slotStart = new Date(queryDate);
				slotStart.setHours(0, 0, 0, 0);
				slotStart.setMinutes(m);
				const slotEnd = new Date(slotStart.getTime() + slotMinutes * 60000);
				// Skip past slots if querying for today (local time)
				if (isTodayLocal && slotStart.getTime() <= now.getTime()) {
					continue;
				}
				const booked = isOverlapping(slotStart.getTime(), slotEnd.getTime());
				slots.push({
					start: slotStart.toISOString(),
					end: slotEnd.toISOString(),
					booked
				});
			}
		}

		// Sort slots by start time
		slots.sort((a, b) => new Date(a.start) - new Date(b.start));
		return res.json({ slots });
	} catch (err) {
		return res.status(400).json({ error: err.message });
	}
});

// Get all appointments with filters
router.get('/', async (req, res) => {
	try {
		const { patientId, doctorId, status, date } = req.query;
		let query = {};
		
		if (patientId) query.patient = patientId;
		if (doctorId) query.doctor = doctorId;
		if (status) query.status = status;
		if (date) {
			const startDate = new Date(date);
			const endDate = new Date(date);
			endDate.setDate(endDate.getDate() + 1);
			query.dateTime = { $gte: startDate, $lt: endDate };
		}
		
		const appointments = await Appointment.find(query)
			.populate('patient', 'name email phone')
			.populate({ path: 'doctor', populate: { path: 'user', select: 'name email phone' } })
			.populate('cancelledBy', 'name email')
			.populate('rescheduledBy', 'name email')
			.sort({ dateTime: 1 })
			.lean();
		res.json(appointments);
	} catch (err) {
		res.status(500).json({ error: 'Internal server error' });
	}
});

// Create new appointment
router.post('/', async (req, res) => {
	try {
		const { patient, doctor, dateTime, reason, duration } = req.body;
		
		// Check if doctor is available
		const doctorDoc = await Doctor.findById(doctor);
		if (!doctorDoc || !doctorDoc.available) {
			return res.status(400).json({ error: 'Doctor is not available' });
		}
		
		// Check for conflicting appointments
		const requestedStart = new Date(dateTime);
		const requestedEnd = new Date(requestedStart.getTime() + (duration || 30) * 60000);
		const conflictingAppointment = await Appointment.findOne({
			doctor,
			status: { $in: ['scheduled', 'confirmed'] },
			$expr: {
				$and: [
					{ $lt: [ '$dateTime', requestedEnd ] },
					{ $gt: [ { $add: [ '$dateTime', { $multiply: [ '$duration', 60000 ] } ] }, requestedStart ] }
				]
			}
		});
		
		if (conflictingAppointment) {
			return res.status(400).json({ error: 'Time slot is already booked' });
		}
		
		const appointment = await Appointment.create({
			patient,
			doctor,
			dateTime,
			reason,
			duration: duration || 30
		});
		
		const populatedAppointment = await Appointment.findById(appointment._id)
			.populate('patient', 'name email phone')
			.populate({ path: 'doctor', populate: { path: 'user', select: 'name email phone' } })
			.lean();
		
		res.status(201).json(populatedAppointment);
	} catch (err) {
		if (err && err.code === 11000) {
			return res.status(400).json({ error: 'Time slot is already booked' });
		}
		res.status(400).json({ error: err.message });
	}
});

// Get appointment by ID
router.get('/:id', async (req, res) => {
	try {
		const appointment = await Appointment.findById(req.params.id)
			.populate('patient', 'name email phone')
			.populate({ path: 'doctor', populate: { path: 'user', select: 'name email phone' } })
			.populate('cancelledBy', 'name email')
			.populate('rescheduledBy', 'name email')
			.lean();
		
		if (!appointment) {
			return res.status(404).json({ error: 'Appointment not found' });
		}
		res.json(appointment);
	} catch (err) {
		res.status(500).json({ error: 'Internal server error' });
	}
});

// Update appointment
router.put('/:id', async (req, res) => {
	try {
		const { reason, notes, prescription } = req.body;
		
		const appointment = await Appointment.findById(req.params.id);
		if (!appointment) {
			return res.status(404).json({ error: 'Appointment not found' });
		}
		
		if (reason) appointment.reason = reason;
		if (notes) appointment.notes = notes;
		if (prescription) appointment.prescription = prescription;
		
		await appointment.save();
		const populatedAppointment = await Appointment.findById(appointment._id)
			.populate('patient', 'name email phone')
			.populate({ path: 'doctor', populate: { path: 'user', select: 'name email phone' } })
			.lean();
		res.json(populatedAppointment);
	} catch (err) {
		res.status(400).json({ error: err.message });
	}
});

// Cancel appointment
router.patch('/:id/cancel', async (req, res) => {
	try {
		const { cancelledBy, cancellationReason } = req.body;
		
		const appointment = await Appointment.findById(req.params.id);
		if (!appointment) {
			return res.status(404).json({ error: 'Appointment not found' });
		}
		
		if (appointment.status === 'cancelled') {
			return res.status(400).json({ error: 'Appointment is already cancelled' });
		}
		
		appointment.status = 'cancelled';
		appointment.cancelledBy = cancelledBy;
		appointment.cancelledAt = new Date();
		appointment.cancellationReason = cancellationReason;
		
		await appointment.save();
		const populatedAppointment = await Appointment.findById(appointment._id)
			.populate('patient', 'name email phone')
			.populate({ path: 'doctor', populate: { path: 'user', select: 'name email phone' } })
			.populate('cancelledBy', 'name email')
			.lean();
		res.json(populatedAppointment);
	} catch (err) {
		res.status(400).json({ error: err.message });
	}
});

// Reschedule appointment
router.patch('/:id/reschedule', async (req, res) => {
	try {
		const { newDateTime, rescheduledBy, rescheduleReason } = req.body;
		
		const appointment = await Appointment.findById(req.params.id);
		if (!appointment) {
			return res.status(404).json({ error: 'Appointment not found' });
		}
		
		if (appointment.status === 'cancelled') {
			return res.status(400).json({ error: 'Cannot reschedule a cancelled appointment' });
		}
		
		// Check for conflicting appointments at new time (interval overlap)
		const newStart = new Date(newDateTime);
		const newEnd = new Date(newStart.getTime() + appointment.duration * 60000);
		const conflictingAppointment = await Appointment.findOne({
			doctor: appointment.doctor,
			status: { $in: ['scheduled', 'confirmed'] },
			_id: { $ne: appointment._id },
			$expr: {
				$and: [
					{ $lt: [ '$dateTime', newEnd ] },
					{ $gt: [ { $add: [ '$dateTime', { $multiply: [ '$duration', 60000 ] } ] }, newStart ] }
				]
			}
		});
		
		if (conflictingAppointment) {
			return res.status(400).json({ error: 'New time slot is already booked' });
		}
		
		appointment.originalDateTime = appointment.dateTime;
		appointment.dateTime = newDateTime;
		appointment.status = 'rescheduled';
		appointment.rescheduledBy = rescheduledBy;
		appointment.rescheduledAt = new Date();
		appointment.rescheduleReason = rescheduleReason;
		
		await appointment.save();
		const populatedAppointment = await Appointment.findById(appointment._id)
			.populate('patient', 'name email phone')
			.populate({ path: 'doctor', populate: { path: 'user', select: 'name email phone' } })
			.populate('rescheduledBy', 'name email')
			.lean();
		res.json(populatedAppointment);
	} catch (err) {
		if (err && err.code === 11000) {
			return res.status(400).json({ error: 'New time slot is already booked' });
		}
		res.status(400).json({ error: err.message });
	}
});

// Update appointment status
router.patch('/:id/status', async (req, res) => {
	try {
		const { status } = req.body;
		
		const validStatuses = ['scheduled', 'confirmed', 'in-progress', 'completed', 'cancelled', 'rescheduled'];
		if (!validStatuses.includes(status)) {
			return res.status(400).json({ error: 'Invalid status' });
		}
		
		const appointment = await Appointment.findById(req.params.id);
		if (!appointment) {
			return res.status(404).json({ error: 'Appointment not found' });
		}
		
		appointment.status = status;
		await appointment.save();
		
		const populatedAppointment = await Appointment.findById(appointment._id)
			.populate('patient', 'name email phone')
			.populate({ path: 'doctor', populate: { path: 'user', select: 'name email phone' } })
			.lean();
		res.json(populatedAppointment);
	} catch (err) {
		res.status(400).json({ error: err.message });
	}
});

// Get appointments by patient
router.get('/patient/:patientId', async (req, res) => {
	try {
		const appointments = await Appointment.find({ patient: req.params.patientId })
			.populate({ path: 'doctor', populate: { path: 'user', select: 'name email phone' } })
			.sort({ dateTime: -1 })
			.lean();
		res.json(appointments);
	} catch (err) {
		res.status(500).json({ error: 'Internal server error' });
	}
});

// Get appointments by doctor
router.get('/doctor/:doctorId', async (req, res) => {
	try {
		const appointments = await Appointment.find({ doctor: req.params.doctorId })
			.populate('patient', 'name email phone')
			.sort({ dateTime: -1 })
			.lean();
		res.json(appointments);
	} catch (err) {
		res.status(500).json({ error: 'Internal server error' });
	}
});

export default router;
