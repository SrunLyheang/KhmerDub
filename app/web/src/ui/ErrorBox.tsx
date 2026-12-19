export function ErrorBox({ message }: { message: string }) {
  if (!message) return null;
  return (
    <p class="errorbox" role="alert">
      {message}
    </p>
  );
}
