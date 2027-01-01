import { Module } from '@nestjs/common';
import { AccountAdministrationModule } from '../identity/administration';
import { AccountModule } from '../identity/accounts';
import { Mutations } from '../management/mutations';
import { ClinicAdministration, ClinicAdministrationController } from './clinic-admin';
import { ClinicPeople } from './clinic-people';
import { ClinicRecords, ClinicRecordsController } from './clinic-records';
import { ClinicController, ClinicService } from './clinics';
import { DoctorsController, DoctorsService } from './doctors';

@Module({ imports: [AccountModule, AccountAdministrationModule], controllers: [ClinicController, ClinicRecordsController, ClinicAdministrationController, DoctorsController], providers: [ClinicService, ClinicRecords, ClinicPeople, ClinicAdministration, DoctorsService, Mutations] })
export class ClinicModule {}
