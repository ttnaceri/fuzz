import '../styles/ai.css';

export default function AiPage() {
  return (
    <section className="ai-embed-page" aria-label="Fuzz AI">
      <iframe
        className="ai-embed-page__frame"
        src="https://updatedai-two.vercel.app/"
        title="Fuzz AI"
        referrerPolicy="strict-origin-when-cross-origin"
      />
    </section>
  );
}
