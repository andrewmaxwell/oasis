import {getView} from '../../supabase.ts';
import {OasisTable} from '../OasisTable.tsx';
import {useData} from '../../hooks/useData.ts';
import {GridColDef} from '@mui/x-data-grid';
import {activeLabel, birthDate, bool, linkButton} from '../cellRenderers.tsx';
import {DiaperSize} from '../../types.ts';
import {queryKeys} from '../../queryClient.ts';

type KidViewRow = {
  id: string;
  name: string;
  gender: string;
  birth_date?: string;
  diaper_size: DiaperSize;
  is_active: boolean;
  notes?: string;
  parent_id: string;
  parent_name: string;
};

const getKids = async () => (await getView('kid_view')) as KidViewRow[];

const columns: GridColDef<KidViewRow>[] = [
  {
    field: 'is_active',
    headerName: 'Active',
    width: 90,
    renderCell: bool,
    valueFormatter: activeLabel,
  },
  {
    field: 'name',
    headerName: 'Name',
    width: 250,
    renderCell: linkButton('kid'),
  },
  {field: 'gender', headerName: 'Gender', width: 100},
  {
    field: 'birth_date',
    headerName: 'Birth Date',
    width: 150,
    renderCell: birthDate,
  },
  {field: 'diaper_size', headerName: 'Diaper Size', width: 100},
  {
    field: 'parent_name',
    headerName: 'Parent',
    width: 250,
    renderCell: linkButton('parent', 'parent_id'),
  },
  {field: 'notes', headerName: 'Notes', width: 400},
];

const KidTablePage = () => {
  const {
    data: kids,
    error,
    refetch,
  } = useData(queryKeys.view('kid_view'), getKids);

  return (
    <OasisTable
      data={kids}
      label="Kid"
      columns={columns}
      mobileColumns={['name', 'diaper_size']}
      newItemUrl="/kid/new"
      emptyMessage="No kids yet — add one from a family's page."
      error={error}
      onRetry={refetch}
    />
  );
};

export default KidTablePage;
