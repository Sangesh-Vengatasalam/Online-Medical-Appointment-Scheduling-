import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import connectToDatabase from './config/db.js';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import User from './models/User.js';

import usersRouter from './routes/users.js';
import doctorsRouter from './routes/doctors.js';
import appointmentsRouter from './routes/appointments.js';

dotenv.config();

const app = express();

app.use(cors());
app.use(express.json());

app.get('/health', (req, res) => {
	res.json({ status: 'ok', db: mongoose.connection.readyState });
});

app.use('/api/users', usersRouter);
app.use('/api/doctors', doctorsRouter);
app.use('/api/appointments', appointmentsRouter);

// Not found handler
app.use((req, res) => {
	res.status(404).json({ error: 'Not Found' });
});

// Error handler
app.use((err, req, res, next) => {
	console.error(err);
	res.status(500).json({ error: 'Internal Server Error' });
});

const startServer = async () => {
	try {
		await connectToDatabase();

		// Ensure default admin exists
		const adminEmail = 'admin@admin.com';
		const existingAdmin = await User.findOne({ email: adminEmail });
		if (!existingAdmin) {
			const hashed = await bcrypt.hash('admin123', 10);
			await User.create({
				name: 'Admin User',
				email: adminEmail,
				password: hashed,
				role: 'admin',
				isVerified: true
			});
			console.log('Default admin user created: admin@admin.com / admin123');
		} else {
			// If password looks like it's not hashed (legacy seed), reset to default hashed password
			if (!existingAdmin.password || !existingAdmin.password.startsWith('$2')) {
				const hashed = await bcrypt.hash('admin123', 10);
				existingAdmin.password = hashed;
				await existingAdmin.save();
				console.log('Existing admin had a plain password. Reset to default: admin@admin.com / admin123');
			} else {
				console.log('Admin user already exists.');
			}
		}

		const port = process.env.PORT || 5000;
		app.listen(port, () => {
			console.log(`Server listening on port ${port}`);
		});
	} catch (error) {
		console.error('Failed to start server:', error.message);
		process.exit(1);
	}
};

startServer();
