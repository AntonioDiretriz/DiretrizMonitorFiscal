import { createContext, useContext, useEffect, useRef, useState, ReactNode } from "react";
import { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { ALL_MODULE_IDS, expandirModulos, type ModuleId } from "@/lib/modules";

type UsuarioPerfil = Tables<"usuarios_perfil">;

interface DepartamentoInfo {
  id: string;
  nome: string;
  cor: string;
}

interface AuthContextType {
  session: Session | null;
  user: User | null;
  ownerUserId: string | null;
  perfilId: string | null;
  papelRotinas: string | null;
  displayName: string;
  loading: boolean;
  /** Entrou pelo link "esqueci a senha" e ainda não definiu a nova. */
  recuperandoSenha: boolean;
  concluirRecuperacao: () => void;
  podeIncluir: boolean;
  podeEditar: boolean;
  podeExcluir: boolean;
  isOwner: boolean;
  isAdmin: boolean;
  modulosPermitidos: ModuleId[];
  temModulo: (id: ModuleId) => boolean;
  departamento: DepartamentoInfo | null;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType>({
  session: null,
  user: null,
  ownerUserId: null,
  perfilId: null,
  papelRotinas: null,
  displayName: "",
  loading: true,
  recuperandoSenha: false,
  concluirRecuperacao: () => {},
  podeIncluir: true,
  podeEditar: true,
  podeExcluir: true,
  isOwner: true,
  isAdmin: true,
  modulosPermitidos: ALL_MODULE_IDS,
  temModulo: () => true,
  departamento: null,
  signOut: async () => {},
});

export const useAuth = () => useContext(AuthContext);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [perfil, setPerfil] = useState<UsuarioPerfil | null>(null);
  const [departamento, setDepartamento] = useState<DepartamentoInfo | null>(null);

  const [recuperandoSenha, setRecuperandoSenha] = useState(() => window.location.hash.includes("type=recovery"));
  const usuarioCarregado = useRef<string | null>(null);

  const loadPerfil = async (userId: string) => {
    // limit(1): com perfil repetido, maybeSingle daria erro e o membro pareceria dono
    const { data } = await supabase
      .from("usuarios_perfil")
      .select("*")
      .eq("user_id", userId)
      .order("created_at")
      .limit(1)
      .maybeSingle();
    setPerfil(data);

    // Carregar departamento se o membro tem departamento_id
    if (data?.departamento_id) {
      const { data: dept } = await supabase
        .from("departamentos")
        .select("id, nome, cor")
        .eq("id", data.departamento_id)
        .maybeSingle();
      setDepartamento(dept ? { id: dept.id, nome: dept.nome, cor: dept.cor } : null);
    } else {
      setDepartamento(null);
    }
  };

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (event, session) => {
        setSession(session);
        if (event === "PASSWORD_RECOVERY") setRecuperandoSenha(true);
        if (event === "INITIAL_SESSION" || event === "SIGNED_IN" || event === "PASSWORD_RECOVERY") {
          const id = session?.user?.id;
          if (!id) {
            setLoading(false);
          } else {
            // Espera o perfil para não mostrar, por um instante, o menu do dono
            if (usuarioCarregado.current !== id) setLoading(true);
            setTimeout(() => {
              loadPerfil(id).finally(() => { usuarioCarregado.current = id; setLoading(false); });
            }, 0);
          }
        }
        if (event === "SIGNED_OUT") {
          usuarioCarregado.current = null;
          setRecuperandoSenha(false);
          setLoading(false);
          setPerfil(null);
          setDepartamento(null);
        }
      }
    );
    return () => subscription.unsubscribe();
  }, []);

  const signOut = async () => {
    await supabase.auth.signOut();
  };

  // Owner = no perfil record → full access to everything
  const isOwner = perfil === null;
  // ownerUserId: team members use their boss's ID; owners use their own ID
  const ownerUserId = perfil?.escritorio_owner_id ?? session?.user?.id ?? null;
  // perfilId: the usuarios_perfil.id for team members (null for owner)
  const perfilId = perfil?.id ?? null;
  const papelRotinas = (perfil as any)?.papel_rotinas ?? null;
  const displayName = perfil?.nome || session?.user?.email?.split("@")[0] || "";
  const isAdmin = isOwner || perfil?.is_admin === true;

  const podeIncluir = isAdmin || perfil?.pode_incluir === true;
  const podeEditar  = isAdmin || perfil?.pode_editar  === true;
  const podeExcluir = isAdmin || perfil?.pode_excluir === true;

  // Modules: admin/owner gets all; regular member gets only what's in modulos[]
  const modulosPermitidos: ModuleId[] = isAdmin
    ? ALL_MODULE_IDS
    : expandirModulos((perfil?.modulos ?? []) as ModuleId[]);

  const temModulo = (id: ModuleId) => modulosPermitidos.includes(id);

  return (
    <AuthContext.Provider value={{
      session,
      user: session?.user ?? null,
      ownerUserId,
      perfilId,
      papelRotinas,
      displayName,
      loading,
      recuperandoSenha,
      concluirRecuperacao: () => setRecuperandoSenha(false),
      podeIncluir,
      podeEditar,
      podeExcluir,
      isOwner,
      isAdmin,
      modulosPermitidos,
      temModulo,
      departamento,
      signOut,
    }}>
      {children}
    </AuthContext.Provider>
  );
}
