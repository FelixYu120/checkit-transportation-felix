import React, { useState } from 'react';
import { ArrowUpRight, Mail, MessageSquare } from 'lucide-react';
import { CHECKIT_CONTACT_EMAIL } from '../../config/contact';
import styles from './Contact.module.css';

function Contact() {
    const [formData, setFormData] = useState({ subject: '', message: '' });
    const handleChange = event => {
        const { name, value } = event.target;
        setFormData(current => ({ ...current, [name]: value }));
    };
    const handleSubmit = event => {
        event.preventDefault();
        const subject = encodeURIComponent(formData.subject.trim());
        const body = encodeURIComponent(formData.message.trim());
        window.location.assign(`mailto:${CHECKIT_CONTACT_EMAIL}?subject=${subject}&body=${body}`);
    };

    return <main className={styles.pageContainer} aria-labelledby="contact-title">
        <div className={styles.layout}>
            <section className={styles.introduction}>
                <span className={styles.eyebrow}>GET IN TOUCH</span>
                <h1 id="contact-title" className={styles.heading}>How can we help?</h1>
                <p className={styles.description}>Questions, feedback, or help with your account. We’d love to hear from you.</p>
                <a className={styles.emailCard} href={`mailto:${CHECKIT_CONTACT_EMAIL}`}>
                    <span className={styles.emailIcon}><Mail size={20} aria-hidden="true" /></span>
                    <span className={styles.emailDetails}><span className={styles.emailLabel}>Email the CheckIt team</span><span className={styles.emailAddress}>{CHECKIT_CONTACT_EMAIL}</span></span>
                    <ArrowUpRight size={17} aria-hidden="true" />
                </a>
            </section>
            <section className={styles.formCard} aria-labelledby="contact-form-title">
                <div className={styles.formHeading}><MessageSquare size={21} aria-hidden="true" /><h2 id="contact-form-title">Send a message</h2></div>
                <p className={styles.formDescription}>Tell us what’s on your mind.</p>
                <form onSubmit={handleSubmit} className={styles.formContainer}>
                    <label className={styles.field} htmlFor="contact-subject">Subject
                        <input id="contact-subject" name="subject" type="text" placeholder="What can we help with?" className={styles.inputField} value={formData.subject} onChange={handleChange} required />
                    </label>
                    <label className={styles.field} htmlFor="contact-message">Message
                        <textarea id="contact-message" name="message" placeholder="Share a little more detail…" className={styles.textArea} value={formData.message} onChange={handleChange} rows={6} required />
                    </label>
                    <div className={styles.formFooter}>
                        <button type="submit" className={styles.submitButton}>Open email app <ArrowUpRight size={16} aria-hidden="true" /></button>
                        <p>Your message opens in your email app, ready to send.</p>
                    </div>
                </form>
            </section>
        </div>
    </main>;
}

export default Contact;
