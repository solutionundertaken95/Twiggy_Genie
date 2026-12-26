import { zodResolver } from '@hookform/resolvers/zod';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { z } from 'zod';
import { safeNextPath } from '@/lib/safe-next';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Field } from '@/components/ui/field';
import { useSession, useSignIn, useSignUp } from '@/features/auth/use-session';
import { errorMessage } from '@/lib/api';

type Mode = 'signin' | 'signup';

const signInSchema = z.object({
  name: z.string(),
  email: z.email('Enter a valid email'),
  password: z.string().min(1, 'Enter your password'),
});
const signUpSchema = signInSchema.extend({
  name: z.string().trim().min(1, 'Enter your name').max(80),
  password: z.string().min(8, 'Use at least 8 characters').max(128),
});
type FormValues = z.infer<typeof signInSchema>;

/** One page for signing in and creating an account (they share the same fields). */
export function LoginPage() {
  const [mode, setMode] = useState<Mode>('signin');
  // Once the form is submitted, AuthForm decides where to go (sign-up → onboarding).
  const [submitted, setSubmitted] = useState(false);
  const [params] = useSearchParams();
  const session = useSession();
  const next = safeNextPath(params.get('next'));

  // Already signed in when arriving here: just continue.
  if (session.data && !submitted) return <Navigate to={next} replace />;

  return (
    <section className="mx-auto max-w-sm px-4 py-16">
      <h1 className="text-2xl font-extrabold tracking-tight">
        {mode === 'signin' ? 'Welcome back' : 'Create your account'}
      </h1>
      <p className="mt-1 text-muted-foreground">
        {mode === 'signin'
          ? 'Sign in to order and chat with Genie.'
          : 'It takes less than a minute.'}
      </p>

      {/* `key` gives each mode a fresh form, with its own validation rules. */}
      <AuthForm key={mode} mode={mode} next={next} onSubmitted={() => setSubmitted(true)} />

      <p className="mt-6 text-center text-sm text-muted-foreground">
        {mode === 'signin' ? 'New to Twiggy?' : 'Already have an account?'}{' '}
        <button
          type="button"
          className="font-semibold text-primary hover:underline"
          onClick={() => setMode(mode === 'signin' ? 'signup' : 'signin')}
        >
          {mode === 'signin' ? 'Create an account' : 'Sign in'}
        </button>
      </p>
    </section>
  );
}

function AuthForm({
  mode,
  next,
  onSubmitted,
}: {
  mode: Mode;
  next: string;
  onSubmitted: () => void;
}) {
  const navigate = useNavigate();
  const signIn = useSignIn();
  const signUp = useSignUp();
  const mutation = mode === 'signup' ? signUp : signIn;
  const form = useForm<FormValues>({
    resolver: zodResolver(mode === 'signup' ? signUpSchema : signInSchema),
    defaultValues: { name: '', email: '', password: '' },
  });
  const { errors } = form.formState;

  const onSubmit = form.handleSubmit((values) => {
    onSubmitted();
    if (mode === 'signup') {
      // New accounts pick their city, diet and allergies next.
      signUp.mutate(values, {
        onSuccess: () =>
          void navigate(`/onboarding?next=${encodeURIComponent(next)}`, { replace: true }),
      });
    } else {
      signIn.mutate(
        { email: values.email, password: values.password },
        { onSuccess: () => void navigate(next, { replace: true }) },
      );
    }
  });

  return (
    <form onSubmit={(event) => void onSubmit(event)} noValidate className="mt-8 space-y-4">
      {mode === 'signup' && (
        <Field id="name" label="Name" error={errors.name?.message}>
          <Input
            id="name"
            autoComplete="name"
            aria-invalid={Boolean(errors.name)}
            {...form.register('name')}
          />
        </Field>
      )}
      <Field id="email" label="Email" error={errors.email?.message}>
        <Input
          id="email"
          type="email"
          autoComplete="email"
          aria-invalid={Boolean(errors.email)}
          {...form.register('email')}
        />
      </Field>
      <Field id="password" label="Password" error={errors.password?.message}>
        <Input
          id="password"
          type="password"
          autoComplete={mode === 'signup' ? 'new-password' : 'current-password'}
          aria-invalid={Boolean(errors.password)}
          {...form.register('password')}
        />
      </Field>

      {mutation.isError && (
        <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {errorMessage(mutation.error)}
        </p>
      )}

      <Button type="submit" className="w-full" size="lg" disabled={mutation.isPending}>
        {mode === 'signin' ? 'Sign in' : 'Create account'}
      </Button>
    </form>
  );
}
