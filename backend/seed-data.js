import mongoose from 'mongoose';
import dotenv from 'dotenv';
import User from './server/models/User.js';
import Doctor from './server/models/Doctor.js';
import bcrypt from 'bcryptjs';

dotenv.config();

const seedDatabase = async () => {
  try {
    // Connect to MongoDB
    await mongoose.connect(process.env.MONGODB_URI, {
      dbName: process.env.MONGODB_DB_NAME,
    });
    console.log('Connected to MongoDB for seeding');

    // Clear existing data
    await User.deleteMany({});
    await Doctor.deleteMany({});

    // Prepare password hashes
    const commonPasswordHash = await bcrypt.hash('password123', 10);
    const adminPasswordHash = await bcrypt.hash('admin123', 10);

    // Create test users (with hashed passwords)
    const users = await User.create([
      {
        name: 'Admin User',
        email: 'admin@admin.com',
        password: adminPasswordHash,
        role: 'admin'
      },
      {
        name: 'John Patient',
        email: 'patient@demo.com',
        password: commonPasswordHash,
        role: 'patient'
      },
      {
        name: 'Dr. Aravind Raj',
        email: 'aravind@demo.com',
        password: commonPasswordHash,
        role: 'doctor'
      },
      {
        name: 'Dr. Priya Lakshmi',
        email: 'priya@demo.com',
        password: commonPasswordHash,
        role: 'doctor'
      },
      {
        name: 'Dr. Karthik Subramanian',
        email: 'karthik@demo.com',
        password: commonPasswordHash,
        role: 'doctor'
      }
    ]);

    console.log('Users created:', users.length);

    // Create doctors (include required fields: qualification, licenseNumber)
    // Note: users[0] is admin, users[1] is patient; doctors start from users[2]
    const doctors = await Doctor.create([
      {
        user: users[2]._id, // Dr. Aravind Raj
        specialization: 'Cardiology',
        qualification: 'MBBS, MD (Cardiology)',
        licenseNumber: 'TN-MCI-1001',
        bio: 'Experienced cardiologist with 15 years of practice',
        available: true
      },
      {
        user: users[3]._id, // Dr. Priya Lakshmi
        specialization: 'Dermatology',
        qualification: 'MBBS, MD (Dermatology)',
        licenseNumber: 'TN-MCI-1002',
        bio: 'Specialist in skin conditions and treatments',
        available: true
      },
      {
        user: users[4]._id, // Dr. Karthik Subramanian
        specialization: 'Neurology',
        qualification: 'MBBS, DM (Neurology)',
        licenseNumber: 'TN-MCI-1003',
        bio: 'Expert in neurological disorders',
        available: true
      }
    ]);

    console.log('Doctors created:', doctors.length);
    console.log('Database seeded successfully!');
    
    // Print the created data for reference
    console.log('\nCreated Users:');
    users.forEach(user => {
      console.log(`- ${user.name} (${user.role}): ${user._id}`);
    });

    console.log('\nCreated Doctors:');
    doctors.forEach(doctor => {
      const user = users.find(u => u._id.equals(doctor.user));
      console.log(`- ${user.name} (${doctor.specialization}): ${doctor._id}`);
    });

  } catch (error) {
    console.error('Error seeding database:', error);
  } finally {
    await mongoose.disconnect();
    console.log('Disconnected from MongoDB');
  }
};

seedDatabase();
